import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { Api, ClientMsg, ServerMsg } from "@damdaman/protocol"
import { Schema } from "effect"
import { PING_MS, PONG_TIMEOUT_MS, browserDeps, lobbySource } from "../src/net/lobby-socket"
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
	receiveRaw(data: string) {
		this.onmessage?.({ data })
	}
	drop(code = 1006) {
		this.readyState = 3
		this.onclose?.({ code })
	}
}

const rig = (signedIn = true) => {
	FakeWebSocket.all = []
	const timers = new Map<number, () => void>()
	const delayOf = new Map<number, number>()
	const page: { visibilityState: DocumentVisibilityState } = { visibilityState: "visible" }
	const doc = Object.assign(new EventTarget(), page)
	const added = spyOn(doc, "addEventListener")
	const removed = spyOn(doc, "removeEventListener")
	const delays: Array<number> = []
	let next = 0
	let session = signedIn
	const deps: LobbySocketDeps = {
		origin: "https://dam.example",
		WebSocket: FakeWebSocket as unknown as typeof WebSocket,
		setTimeout: (run, ms) => {
			delays.push(ms)
			timers.set(++next, run)
			delayOf.set(next, ms)
			return next
		},
		clearTimeout: (handle) => void timers.delete(handle),
		signedIn: () => Promise.resolve(session),
		document: doc,
	}
	const events: Array<LobbyEvent> = []
	const source = lobbySource(deps)
	const unsubscribe = source.subscribe((event) => events.push(event))
	return {
		source,
		unsubscribe,
		events,
		delays,
		/** The delays of retries only: no heartbeat or first-frame timers. */
		retryDelays: () => delays.filter((ms) => ms !== PING_MS && ms !== PONG_TIMEOUT_MS),
		timers,
		signOut: () => (session = false),
		ws: () => FakeWebSocket.all.at(-1)!,
		/** Runs the pending retry, like its timer firing. */
		fire: () => {
			const [handle, run] = [...timers][0]!
			timers.delete(handle)
			run()
		},
		/** Runs the pending timer that was set with this delay. */
		fireDelay: (ms: number) => {
			const [handle] = [...delayOf].find(([h, d]) => d === ms && timers.has(h))!
			const run = timers.get(handle)!
			timers.delete(handle)
			run()
		},
		added,
		removed,
		/** Sets the page's visibility and tells the listeners. */
		setVisibility: (state: DocumentVisibilityState) => {
			doc.visibilityState = state
			doc.dispatchEvent(new Event("visibilitychange"))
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
		expect(r.retryDelays()).toEqual(tries)
		expect(r.connections().at(-1)).toBe("connecting")
		r.ws().open()
		r.ws().receive(status)
		expect(r.connections().at(-1)).toBe("live")
		r.ws().drop()
		await flush()
		expect(r.retryDelays().at(-1)).toBe(RETRY_MS[0]) // the schedule started over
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

describe("lobbySource heartbeat", () => {
	const idle = (r: ReturnType<typeof rig>) => {
		r.ws().open()
		r.ws().receive(status)
	}

	test("pings PING_MS after the first frame and the pong schedules the next ping", () => {
		const r = rig()
		idle(r)
		expect(r.delays).toEqual([PONG_TIMEOUT_MS, PING_MS]) // the first-frame watchdog, then the ping
		r.fireDelay(PING_MS)
		expect(r.ws().sent).toEqual(["ping"])
		expect(r.delays).toEqual([PONG_TIMEOUT_MS, PING_MS, PONG_TIMEOUT_MS])
		r.ws().receiveRaw("pong")
		expect(r.delays).toEqual([PONG_TIMEOUT_MS, PING_MS, PONG_TIMEOUT_MS, PING_MS])
		expect(r.timers.size).toBe(1) // the pong timeout is gone
	})

	test("a pong is never a message and logs no warning", () => {
		const warn = spyOn(console, "warn")
		warn.mockClear()
		const r = rig()
		idle(r)
		r.fireDelay(PING_MS)
		r.ws().receiveRaw("pong")
		expect(r.events.filter((e) => e.kind === "message")).toEqual([{ kind: "message", msg: status }])
		expect(warn).not.toHaveBeenCalled()
	})

	test("a pong is the first frame too", () => {
		const r = rig()
		r.ws().open()
		r.ws().receiveRaw("pong")
		expect(r.connections()).toEqual(["connecting", "live"])
		expect(r.timers.size).toBe(1) // the watchdog is gone, the ping is due
		expect(r.delays.at(-1)).toBe(PING_MS)
	})

	test("no pong in time closes the socket and the next one's status replaces a stale in_match", async () => {
		const r = rig()
		idle(r)
		const stale = ServerMsg.cases["lobby:status"].make({
			status: "in_match",
			invitesIn: [],
			inviteOut: null,
		})
		r.ws().receive(stale)
		const first = r.ws()
		r.fireDelay(PING_MS)
		r.fireDelay(PONG_TIMEOUT_MS)
		expect(first.closedByClient).toBe(true)
		expect(r.connections().at(-1)).toBe("connecting")
		expect(r.timers.size).toBe(1) // only the retry
		expect(r.delays.at(-1)).toBe(RETRY_MS[0])
		r.fire()
		expect(FakeWebSocket.all).toHaveLength(2)
		r.ws().open()
		r.ws().receive(status)
		const statuses = r.events.flatMap((e) =>
			e.kind === "message" && ServerMsg.guards["lobby:status"](e.msg) ? [e.msg.status] : [],
		)
		expect(statuses).toEqual(["idle", "in_match", "idle"])
		expect(r.connections().at(-1)).toBe("live")
	})

	test("a frame other than a pong also answers a ping", () => {
		const r = rig()
		idle(r)
		r.fireDelay(PING_MS)
		r.ws().receive(status)
		expect(r.timers.size).toBe(1)
		expect(r.ws().closedByClient).toBe(false)
	})

	test("visible with an open socket pings at once, once", () => {
		const r = rig()
		idle(r)
		r.setVisibility("hidden")
		expect(r.ws().sent).toEqual([])
		r.setVisibility("visible")
		expect(r.ws().sent).toEqual(["ping"])
		expect(r.timers.size).toBe(1) // the pong timeout; the ping timer was cleared
		r.setVisibility("visible")
		expect(r.ws().sent).toEqual(["ping"]) // a pong is already pending
		r.fireDelay(PONG_TIMEOUT_MS)
		expect(r.ws().closedByClient).toBe(true)
	})

	test("visible after a silent drop connects at once instead of at the retry delay", async () => {
		const r = rig()
		idle(r)
		r.ws().drop()
		await flush()
		expect(r.timers.size).toBe(1)
		r.setVisibility("visible")
		expect(FakeWebSocket.all).toHaveLength(2)
		expect(r.timers.size).toBe(1) // the retry is gone; the new socket has its watchdog
	})

	test("visible after a silent drop: ping, no pong, reconnect, and the new socket's status arrives", () => {
		const r = rig()
		idle(r)
		const first = r.ws()
		r.setVisibility("visible")
		expect(first.sent).toEqual(["ping"])
		r.fireDelay(PONG_TIMEOUT_MS)
		expect(first.closedByClient).toBe(true)
		expect(r.connections().at(-1)).toBe("connecting")
		r.fire() // the retry
		expect(FakeWebSocket.all).toHaveLength(2)
		r.ws().open()
		r.ws().receive(status)
		expect(r.events.at(-1)).toEqual({ kind: "message", msg: status })
		expect(r.connections().at(-1)).toBe("live")
	})

	test("a socket that never delivers a frame is closed after PONG_TIMEOUT_MS and retried", () => {
		const r = rig()
		const first = r.ws() // stuck connecting
		r.fireDelay(PONG_TIMEOUT_MS)
		expect(first.closedByClient).toBe(true)
		expect(r.connections().at(-1)).toBe("connecting")
		expect(r.retryDelays()).toEqual([RETRY_MS[0]]) // the backoff was not reset
		r.fire()
		expect(FakeWebSocket.all).toHaveLength(2)
		r.fireDelay(PONG_TIMEOUT_MS)
		expect(r.retryDelays()).toEqual([RETRY_MS[0], RETRY_MS[1]])
	})

	test("a drop before the first frame cancels the watchdog", async () => {
		const r = rig()
		r.ws().drop()
		await flush()
		expect(r.timers.size).toBe(1) // only the retry
		expect(r.delays.at(-1)).toBe(RETRY_MS[0])
	})

	test("visible during a connecting socket or after the lobby stopped does nothing", async () => {
		const r = rig()
		r.setVisibility("visible") // the first socket has not opened
		expect(FakeWebSocket.all).toHaveLength(1)
		r.ws().drop(4029)
		await flush()
		r.setVisibility("visible")
		expect(FakeWebSocket.all).toHaveLength(1)
	})

	test("unsubscribe clears the ping and pong timers and the listener", () => {
		const r = rig()
		idle(r)
		expect(r.added).toHaveBeenCalledTimes(1)
		r.fireDelay(PING_MS)
		expect(r.timers.size).toBe(1)
		r.unsubscribe()
		expect(r.timers.size).toBe(0)
		expect(r.removed).toHaveBeenCalledTimes(1)
		expect(r.removed.mock.calls[0]![1]).toBe(r.added.mock.calls[0]![1]) // the same handler
	})
})

describe("browserDeps().signedIn", () => {
	let stub: ReturnType<typeof stubFetch>
	// browserDeps reads the page's origin and document.
	beforeEach(() => {
		;(globalThis as { location?: unknown }).location = { origin: "https://dam.example" }
		;(globalThis as { document?: unknown }).document = {}
	})
	afterEach(() => {
		stub.restore()
		delete (globalThis as { location?: unknown }).location
		delete (globalThis as { document?: unknown }).document
	})

	test("is false only when /api/me says NotSignedIn", async () => {
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await browserDeps().signedIn()).toBe(false)
		expect(stub.asked[0]!.url.pathname).toBe("/api/me")
	})

	test("is true for a user, a server error and a network error", async () => {
		const me = {
			userId: `us_${"a".repeat(26)}`,
			name: "Sekar",
			avatarUrl: null,
			provider: null,
			rated: false,
			title: null,
		}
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
