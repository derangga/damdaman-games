import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { Api, ClientMsg, ServerMsg } from "@damdaman/protocol"
import { Schema } from "effect"
import { browserDeps, lobbySource } from "../src/net/lobby-socket"
import type { LobbyEvent, LobbySocketDeps } from "../src/net/lobby-socket"
import { RETRY_LAST_MS, RETRY_MS } from "../src/net/room-socket"
import { failure, stubFetch } from "./fake-fetch"

const encodeServer = Schema.encodeSync(Schema.fromJsonString(ServerMsg))
const decodeClient = Schema.decodeUnknownSync(Schema.fromJsonString(ClientMsg))

class FakeWebSocket {
	static all: Array<FakeWebSocket> = []
	readyState = 0
	sent: Array<string> = []
	onmessage: ((event: { data: string }) => void) | null = null
	onclose: ((event: { code: number }) => void) | null = null
	closedByClient = false
	constructor(readonly url: string) {
		FakeWebSocket.all.push(this)
	}
	send(data: string) {
		this.sent.push(data)
	}
	close() {
		this.closedByClient = true
		this.readyState = 3
	}
	open() {
		this.readyState = 1
	}
	receive(msg: ServerMsg) {
		this.onmessage?.({ data: encodeServer(msg) })
	}
	drop(code = 1006) {
		this.readyState = 3
		this.onclose?.({ code })
	}
}

const rig = (signedIn = true) => {
	FakeWebSocket.all = []
	const timers = new Map<number, () => void>()
	const delays: Array<number> = []
	let next = 0
	let session = signedIn
	const deps: LobbySocketDeps = {
		origin: "https://dam.example",
		WebSocket: FakeWebSocket as unknown as typeof WebSocket,
		setTimeout: (run, ms) => {
			delays.push(ms)
			timers.set(++next, run)
			return next
		},
		clearTimeout: (handle) => void timers.delete(handle),
		signedIn: () => Promise.resolve(session),
	}
	const events: Array<LobbyEvent> = []
	const source = lobbySource(deps)
	const unsubscribe = source.subscribe((event) => events.push(event))
	return {
		source,
		unsubscribe,
		events,
		delays,
		timers,
		signOut: () => (session = false),
		ws: () => FakeWebSocket.all.at(-1)!,
		/** Runs the pending retry, like its timer firing. */
		fire: () => {
			const [handle, run] = [...timers][0]!
			timers.delete(handle)
			run()
		},
		connections: () => events.flatMap((e) => (e.kind === "connection" ? [e.state] : [])),
	}
}

const status = ServerMsg.cases["lobby:status"].make({
	status: "idle",
	invitesIn: [],
	inviteOut: null,
})
const flush = () =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, 0)
	})

beforeEach(() => spyOn(console, "warn").mockImplementation(() => {}))

describe("lobbySource", () => {
	test("opens /ws/lobby on wss from an https origin and is live at the first frame", () => {
		const r = rig()
		expect(r.ws().url).toBe("wss://dam.example/ws/lobby")
		expect(r.connections()).toEqual(["connecting"])
		r.ws().open()
		expect(r.connections()).toEqual(["connecting"]) // an open socket the server has not spoken on is not live yet
		r.ws().receive(status)
		expect(r.connections()).toEqual(["connecting", "live"])
		expect(r.events.at(-1)).toEqual({ kind: "message", msg: status })
	})

	test("sends ClientMsg only on an open socket", () => {
		const r = rig()
		const join = ClientMsg.cases["queue:join"].make({ mode: 10, preset: "klasik" })
		r.source.send(join) // still connecting
		expect(r.ws().sent).toEqual([])
		r.ws().open()
		r.source.send(join)
		expect(r.ws().sent.map((text) => decodeClient(text))).toEqual([join])
	})

	test("a frame that does not decode is logged and dropped", () => {
		const r = rig()
		r.ws().open()
		r.ws().onmessage?.({ data: "not json" })
		r.ws().onmessage?.({ data: JSON.stringify({ tag: "nope" }) })
		expect(r.events.filter((e) => e.kind === "message")).toEqual([])
		expect(r.connections()).toEqual(["connecting"])
	})

	test("reconnects forever on the room schedule, and a frame resets it", async () => {
		const r = rig()
		r.ws().open()
		r.ws().receive(status)
		const tries = [...RETRY_MS, RETRY_LAST_MS, RETRY_LAST_MS, RETRY_LAST_MS]
		for (const _ of tries) {
			r.ws().drop()
			await flush()
			r.fire()
		}
		expect(r.delays).toEqual(tries)
		expect(r.connections().at(-1)).toBe("connecting")
		r.ws().open()
		r.ws().receive(status)
		expect(r.connections().at(-1)).toBe("live")
		r.ws().drop()
		await flush()
		expect(r.delays.at(-1)).toBe(RETRY_MS[0]) // the schedule started over
	})

	test("a socket that never opened is retried while the session is good", async () => {
		const r = rig()
		r.ws().drop()
		await flush()
		expect(r.timers.size).toBe(1)
		r.fire()
		expect(FakeWebSocket.all).toHaveLength(2)
	})

	test("a socket that never opened and a signed-out probe stops for good", async () => {
		const r = rig()
		r.signOut()
		r.ws().drop()
		await flush()
		expect(r.connections().at(-1)).toBe("closed")
		expect(r.timers.size).toBe(0)
		expect(FakeWebSocket.all).toHaveLength(1)
	})

	test("1008 stops for good", async () => {
		const r = rig()
		r.ws().open()
		r.ws().receive(status)
		r.ws().drop(1008)
		await flush()
		expect(r.connections().at(-1)).toBe("closed")
		expect(r.timers.size).toBe(0)
	})

	test("4029 stops for good as limited, with no retry", async () => {
		const r = rig()
		r.ws().drop(4029)
		await flush()
		expect(r.connections().at(-1)).toBe("limited")
		expect(r.timers.size).toBe(0)
		expect(FakeWebSocket.all).toHaveLength(1)
	})

	test("the last unsubscribe closes the socket and cancels the retry", async () => {
		const r = rig()
		r.ws().open()
		r.ws().receive(status)
		const first = r.ws()
		r.ws().drop()
		await flush()
		expect(r.timers.size).toBe(1)
		r.unsubscribe()
		expect(r.timers.size).toBe(0)
		const second = rig()
		const live = second.ws()
		live.open()
		second.unsubscribe()
		expect(live.closedByClient).toBe(true)
		expect(first.closedByClient).toBe(false) // it had already dropped
	})
})

describe("browserDeps().signedIn", () => {
	let stub: ReturnType<typeof stubFetch>
	// browserDeps reads the page's origin.
	beforeEach(() => {
		;(globalThis as { location?: unknown }).location = { origin: "https://dam.example" }
	})
	afterEach(() => {
		stub.restore()
		delete (globalThis as { location?: unknown }).location
	})

	test("is false only when /api/me says NotSignedIn", async () => {
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await browserDeps().signedIn()).toBe(false)
		expect(stub.asked[0]!.url.pathname).toBe("/api/me")
	})

	test("is true for a user, a server error and a network error", async () => {
		const me = { userId: `us_${"a".repeat(26)}`, name: "Sekar", avatarUrl: null, provider: null }
		stub = stubFetch(() => Response.json(me))
		expect(await browserDeps().signedIn()).toBe(true)
		stub.restore()
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await browserDeps().signedIn()).toBe(true)
		stub.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await browserDeps().signedIn()).toBe(true)
	})
})
