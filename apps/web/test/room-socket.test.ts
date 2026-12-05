import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import {
	applyTurn,
	claimDam,
	initialState,
	legalTurns,
	outcome,
	presetRules,
} from "@damdaman/engine"
import type { GameState } from "@damdaman/engine"
import { ClientMsg, IllegalTurn, ServerMsg, StaleSeq } from "@damdaman/protocol"
import type { MatchView, RoomId, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import type { MatchEvent } from "../src/match/types"
import {
	RECONNECT_WINDOW_MS,
	RETRY_LAST_MS,
	RETRY_MS,
	roomSource,
	type RoomSocketDeps,
} from "../src/net/room-socket"

const roomId = `rm_${"r".repeat(26)}` as RoomId
const encodeServer = Schema.encodeSync(Schema.fromJsonString(ServerMsg))
const decodeClient = Schema.decodeUnknownSync(Schema.fromJsonString(ClientMsg))

class FakeWebSocket {
	static all: FakeWebSocket[] = []
	readyState = 0
	sent: string[] = []
	onopen: (() => void) | null = null
	onmessage: ((event: { data: unknown }) => void) | null = null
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
	/** What the test sees the client send. */
	get sentMsgs() {
		return this.sent.map((text) => decodeClient(text))
	}
	open() {
		this.readyState = 1
		this.onopen?.()
	}
	receive(msg: ServerMsg | string) {
		this.onmessage?.({ data: typeof msg === "string" ? msg : encodeServer(msg) })
	}
	drop(code = 1006) {
		this.readyState = 3
		this.onclose?.({ code })
	}
}

/** Timers and a clock a test moves by hand. */
const rig = () => {
	FakeWebSocket.all = []
	let now = 1_000_000
	let next = 0
	const timers = new Map<number, { at: number; run: () => void }>()
	const delays: number[] = []
	const visibility = new EventTarget()
	const doc = { visibilityState: "visible" as string }
	const deps: RoomSocketDeps = {
		origin: "http://localhost:5173",
		WebSocket: FakeWebSocket as unknown as typeof WebSocket,
		setTimeout: (run, ms) => {
			delays.push(ms)
			timers.set(++next, { at: now + ms, run })
			return next
		},
		clearTimeout: (handle) => void timers.delete(handle as number),
		now: () => now,
		document: Object.assign(visibility, doc) as unknown as RoomSocketDeps["document"],
	}
	const advance = (ms: number) => {
		const end = now + ms
		for (;;) {
			const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
			if (!due) break
			timers.delete(due[0])
			now = Math.max(now, due[1].at)
			due[1].run()
		}
		now = end
	}
	return {
		deps,
		delays,
		timers,
		advance,
		hide: () => (doc.visibilityState = "hidden"),
		show: () => {
			doc.visibilityState = "visible"
			visibility.dispatchEvent(new Event("visibilitychange"))
		},
		listening: () => (visibility as unknown as { listenerCount?: number }).listenerCount,
		ws: () => FakeWebSocket.all[FakeWebSocket.all.length - 1]!,
	}
}

const id = (letter: string) => `us_${letter.repeat(26)}` as UserId
const card = (letter: string) => ({
	userId: id(letter),
	name: letter,
	avatarUrl: null,
	connected: true,
})
const setup = { rules: presetRules("klasik", 10), preset: "klasik" as const }

const viewOf = (game: GameState, seq: number, you: "A" | "B" = "A"): MatchView => ({
	seq,
	roomId,
	setup,
	seats: { A: card("a"), B: card("b") },
	you,
	game,
	turnDeadline: 5_000_000,
	serverNow: 1_000_000,
	drawOffer: null,
	status: "playing",
})

const start = () => initialState(setup.rules, "A")
const firstTurn = (game: GameState) => legalTurns(game)[0]!

/** What the Room broadcasts after it applies a turn. */
const turnPlayed = (game: GameState, seq: number): { msg: ServerMsg; after: GameState } => {
	const turn = firstTurn(game)
	const played = applyTurn(game, turn)
	if (!played.ok) throw new Error("the test turn must be legal")
	return {
		after: played.value.state,
		msg: {
			_tag: "game:turn_played",
			seq,
			seat: turn.seat,
			path: turn.path,
			captured: played.value.captured,
			promoted: played.value.promoted,
			pendingDam: played.value.state.pendingDam,
			turnDeadline: 6_000_000,
		},
	}
}

const open = (deps: RoomSocketDeps) => {
	const source = roomSource(roomId, deps)
	const events: MatchEvent[] = []
	const dispose = source.subscribe((event) => events.push(event))
	const ws = FakeWebSocket.all[FakeWebSocket.all.length - 1]!
	ws.open()
	return { source, events, dispose, ws }
}

/** Fails every try, 4 s apart, until the source stops. */
const failUntilStopped = (t: ReturnType<typeof rig>) => {
	for (;;) {
		t.ws().drop()
		if (t.timers.size === 0) return
		t.advance(RETRY_LAST_MS)
	}
}

const kinds = (events: MatchEvent[]) => events.map((event) => event._tag)
const board = (game: GameState) => JSON.stringify([...game.board].sort())

let warn: ReturnType<typeof spyOn<Console, "warn">>
beforeEach(() => {
	warn = spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => warn.mockRestore())

describe("room socket: folding messages", () => {
	test("connects to the room's socket URL and passes a snapshot on", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		expect(ws.url).toBe(`ws://localhost:5173/ws/room?id=${roomId}`)
		const view = viewOf(start(), 0)
		ws.receive({ _tag: "room:snapshot", view })
		const snapshot = events.find((event) => event._tag === "snapshot")
		expect(snapshot).toMatchObject({ view: { seq: 0, roomId, you: "A" } })
		// The map came through the JSON wire form intact.
		expect(snapshot && "view" in snapshot && board(snapshot.view.game)).toBe(board(view.game))
	})

	test("a turn with seq + 1 is applied by the engine and played", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 0) })
		const { msg, after } = turnPlayed(game, 1)
		ws.receive(msg)
		const played = events[events.length - 1]!
		expect(played._tag).toBe("played")
		if (played._tag !== "played") return
		expect(played.view.seq).toBe(1)
		expect(played.view.turnDeadline).toBe(6_000_000)
		expect(board(played.view.game)).toBe(board(after))
		expect(played.step).toMatchObject({ kind: "turn", seat: "A" })
		expect(ws.sentMsgs).toEqual([])
	})

	test("a gap sends room:sync once and ignores messages until the snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 0) })
		const second = turnPlayed(game, 2).msg // seq 1 was lost
		ws.receive(second)
		ws.receive(second)
		expect(ws.sentMsgs).toEqual([{ _tag: "room:sync" }])
		expect(kinds(events)).not.toContain("played")

		// Even a message that fits the old seq is ignored while waiting.
		ws.receive(turnPlayed(game, 1).msg)
		expect(kinds(events)).not.toContain("played")

		const first = turnPlayed(game, 1)
		const view = viewOf(first.after, 1)
		ws.receive({ _tag: "room:snapshot", view })
		ws.receive(turnPlayed(first.after, 2).msg)
		expect(events.filter((event) => event._tag === "played")).toHaveLength(1)
		expect(ws.sentMsgs).toHaveLength(1)
	})

	test("a turn the engine disagrees with sends room:sync", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 0) })
		const { msg } = turnPlayed(game, 1)
		if (msg._tag !== "game:turn_played") throw new Error("unreachable")
		ws.receive({ ...msg, promoted: !msg.promoted })
		expect(kinds(events)).not.toContain("played")
		expect(ws.sentMsgs).toEqual([{ _tag: "room:sync" }])

		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 0) })
		ws.receive({ ...msg, path: ["0,0", "0,1"] as never }) // not a legal turn
		expect(ws.sentMsgs).toHaveLength(2)
	})

	test("a frame that does not decode is logged and sends room:sync", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		ws.receive("not json")
		ws.receive(JSON.stringify({ _tag: "game:turn_played", seq: "one" }))
		expect(warn).toHaveBeenCalledTimes(2)
		expect(warn.mock.calls[0]![1]).toBe("not json")
		expect(ws.sentMsgs).toEqual([{ _tag: "room:sync" }, { _tag: "room:sync" }])
		expect(kinds(events)).toEqual(["connection", "snapshot"])
	})

	test("game:rejected maps to the store's rejection, and an error is only logged", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		ws.receive({
			_tag: "game:rejected",
			seq: 0,
			error: new IllegalTurn({ reason: "must_capture" }),
		})
		const rejected = events[events.length - 1]!
		expect(rejected).toMatchObject({
			_tag: "rejected",
			error: { _tag: "IllegalTurn", reason: "must_capture" },
		})
		ws.receive({ _tag: "error", tag: "ParseError", message: "Not a valid room message" })
		expect(warn).toHaveBeenCalledTimes(1)
		expect(events[events.length - 1]).toBe(rejected)
		expect(ws.sentMsgs).toEqual([])
	})

	test("a StaleSeq ahead of this client asks for a snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		ws.receive({
			_tag: "game:rejected",
			seq: 3,
			error: new StaleSeq({ expected: 3, got: 0 }),
		})
		expect(ws.sentMsgs).toEqual([{ _tag: "room:sync" }])
		expect(kinds(events)).not.toContain("rejected")
	})

	test("submitTurn and claimDam send the last seq", () => {
		const t = rig()
		const { source, ws } = open(t.deps)
		const game = start()
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 4) })
		const turn = firstTurn(game)
		source.submitTurn(turn.path)
		const points = ["0,0", "1,0"] as never
		source.claimDam(points)
		expect(ws.sentMsgs).toEqual([
			{ _tag: "game:turn", seq: 4, path: turn.path },
			{ _tag: "game:claim_dam", seq: 4, points },
		])
	})

	test("a draw offer sets the offer, and the next turn of the other seat drops it", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 0) })
		ws.receive({ _tag: "game:draw_offered", seq: 1, by: "B" })
		const offered = events[events.length - 1]!
		expect(offered).toMatchObject({ _tag: "updated", view: { seq: 1, drawOffer: "B" } })
		ws.receive(turnPlayed(game, 2).msg) // A moves: the offer by B goes
		expect(events[events.length - 1]).toMatchObject({
			_tag: "played",
			view: { seq: 2, drawOffer: null },
		})
	})

	test("follows a whole match, with DAM claims, and an engine end needs no second snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		let game = start()
		let seq = 0
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, seq) })
		let claims = 0
		for (let ply = 0; outcome(game).kind === "ongoing"; ply++) {
			expect(ply).toBeLessThan(2000)
			if (game.pendingDam && ply % 2 === 0) {
				const { against, count } = game.pendingDam
				const points = [...game.board]
					.filter(([, stone]) => stone.seat === against)
					.slice(0, count)
					.map(([point]) => point)
				const claimed = claimDam(game, game.turn, points)
				if (!claimed.ok) throw new Error("the test claim must be legal")
				game = claimed.value
				ws.receive({ _tag: "game:dam_claimed", seq: ++seq, seat: game.turn, points })
				claims++
				if (outcome(game).kind !== "ongoing") break
			}
			const next = turnPlayed(game, ++seq)
			ws.receive(next.msg)
			game = next.after
			const last = events[events.length - 1]!
			expect(last._tag).toBe("played")
			if (last._tag === "played") expect(board(last.view.game)).toBe(board(game))
		}
		const before = events.length
		ws.receive({
			_tag: "room:ended",
			seq: seq + 1,
			summary: {
				roomId,
				setup,
				seats: { A: id("a"), B: id("b") },
				firstSeat: "A",
				result: { kind: "draw", reason: "agreed" },
				turns: game.ply,
				startedAt: 0,
				endedAt: 1,
			},
		})
		expect(events).toHaveLength(before)
		expect(ws.sentMsgs).toEqual([])
		expect(claims).toBeGreaterThanOrEqual(0)
		const lastPlayed = events.filter((event) => event._tag === "played").pop()
		expect(lastPlayed).toMatchObject({ view: { status: "ended" } })
	})

	test("room:ended for a match the engine has not finished is an update", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		ws.receive({
			_tag: "room:ended",
			seq: 1,
			summary: {
				roomId,
				setup,
				seats: { A: id("a"), B: id("b") },
				firstSeat: "A",
				result: { kind: "win", winner: "B", reason: "resign" },
				turns: 0,
				startedAt: 0,
				endedAt: 1,
			},
		})
		expect(events[events.length - 1]).toMatchObject({
			_tag: "updated",
			view: { seq: 1, status: "ended" },
		})
	})
})

describe("room socket: reconnect", () => {
	test("retries after 0.5, 1, 2, then every 4 s, and gives up 60 s after the drop", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		let current = ws
		current.drop()
		const expected = [...RETRY_MS, RETRY_LAST_MS, RETRY_LAST_MS, RETRY_LAST_MS]
		for (const delay of expected) {
			expect(t.delays[t.delays.length - 1]).toBe(delay)
			const count = FakeWebSocket.all.length
			t.advance(delay - 1)
			expect(FakeWebSocket.all).toHaveLength(count) // not before the delay
			t.advance(1)
			expect(FakeWebSocket.all).toHaveLength(count + 1)
			current = t.ws()
			current.drop() // the try fails without opening
		}
		// The last try dropped and a retry waits: keep failing the tries until the source stops.
		while (t.timers.size > 0) {
			t.advance(RETRY_LAST_MS)
			t.ws().drop()
		}
		expect(events[events.length - 1]).toEqual({
			_tag: "connection",
			state: { kind: "closed", why: "lost" },
		})
		expect(t.timers.size).toBe(0)
		const total = FakeWebSocket.all.length
		t.advance(RECONNECT_WINDOW_MS)
		expect(FakeWebSocket.all).toHaveLength(total)
		// The first socket, tries at 0.5, 1.5 and 3.5 s, then every 4 s: 59.5 s is the last one inside the window, 63.5 s ends it.
		expect(total).toBe(19)
	})

	test("the first snapshot of a socket resets the schedule and the window", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		ws.drop()
		t.advance(500)
		t.ws().drop()
		t.advance(1000)
		t.ws().open()
		expect(events[events.length - 1]).toEqual({
			_tag: "connection",
			state: { kind: "reconnecting" },
		}) // open alone is not enough
		t.ws().receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		expect(events.map((event) => event._tag).slice(-2)).toEqual(["connection", "snapshot"])
		expect(events[events.length - 2]).toEqual({ _tag: "connection", state: { kind: "live" } })
		t.advance(50_000) // far past 60 s since the first drop
		t.ws().drop()
		expect(t.delays[t.delays.length - 1]).toBe(500)
		expect(events[events.length - 1]).toEqual({
			_tag: "connection",
			state: { kind: "reconnecting" },
		})
	})

	test("a reconnect gets a snapshot, and the board after it is the Room's", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive({ _tag: "room:snapshot", view: viewOf(game, 0) })
		const { msg, after } = turnPlayed(game, 1)
		ws.receive(msg)
		ws.drop()
		t.advance(500)
		const again = t.ws()
		again.open()
		again.receive({ _tag: "room:snapshot", view: viewOf(after, 1) })
		expect(events[events.length - 1]).toMatchObject({ _tag: "snapshot", view: { seq: 1 } })
		// The fold starts again from the snapshot.
		again.receive(turnPlayed(after, 2).msg)
		expect(events[events.length - 1]!._tag).toBe("played")
	})

	test("a socket the Room closes right after the upgrade (1011) does not reset the schedule", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.drop(1011)
		const delays: number[] = []
		for (;;) {
			delays.push(t.delays[t.delays.length - 1]!)
			t.advance(delays[delays.length - 1]!)
			t.ws().open()
			t.ws().drop(1011) // accepted, then closed: no snapshot
			if (t.timers.size === 0) break
		}
		expect(delays.slice(0, 5)).toEqual([...RETRY_MS, RETRY_LAST_MS, RETRY_LAST_MS])
		expect(events[events.length - 1]).toEqual({
			_tag: "connection",
			state: { kind: "closed", why: "lost" },
		})
		expect(delays.length).toBeLessThan(20)
	})

	for (const [code, why] of [
		[4001, "replaced"],
		[4003, "no_seat"],
	] as const) {
		test(`close ${code} stops with a reason and never retries`, () => {
			const t = rig()
			const { events, ws } = open(t.deps)
			ws.drop(code)
			expect(events[events.length - 1]).toEqual({
				_tag: "connection",
				state: { kind: "closed", why },
			})
			expect(t.timers.size).toBe(0)
			t.advance(RECONNECT_WINDOW_MS)
			expect(FakeWebSocket.all).toHaveLength(1)
			t.show() // coming back to the tab does not revive it
			expect(FakeWebSocket.all).toHaveLength(1)
		})
	}
})

describe("room socket: visibility and cleanup", () => {
	test("visible again with an open socket sends room:sync", () => {
		const t = rig()
		const { ws } = open(t.deps)
		ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		t.hide()
		expect(ws.sentMsgs).toEqual([])
		t.show()
		expect(ws.sentMsgs).toEqual([{ _tag: "room:sync" }])
	})

	test("visible again while waiting to retry reconnects now", () => {
		const t = rig()
		const { ws } = open(t.deps)
		ws.drop()
		expect(t.timers.size).toBe(1)
		t.show()
		expect(FakeWebSocket.all).toHaveLength(2)
		expect(t.timers.size).toBe(0) // the waiting retry is cancelled
		t.advance(10_000)
		expect(FakeWebSocket.all).toHaveLength(2)
	})

	test("visible again after giving up reconnects", () => {
		const t = rig()
		const { ws } = open(t.deps)
		ws.drop()
		t.advance(500)
		failUntilStopped(t)
		const total = FakeWebSocket.all.length
		t.show()
		expect(FakeWebSocket.all).toHaveLength(total + 1)
	})

	test("unsubscribe closes the socket, stops the timer and ignores later events", () => {
		const t = rig()
		const { events, ws, dispose } = open(t.deps)
		ws.drop()
		expect(t.timers.size).toBe(1)
		dispose()
		expect(t.timers.size).toBe(0)
		t.advance(RECONNECT_WINDOW_MS)
		expect(FakeWebSocket.all).toHaveLength(1)
		t.show()
		expect(FakeWebSocket.all).toHaveLength(1)

		const live = rig()
		const second = open(live.deps)
		second.dispose()
		expect(second.ws.closedByClient).toBe(true)
		expect(second.ws.onclose).toBeNull()
		const count = events.length
		second.ws.receive({ _tag: "room:snapshot", view: viewOf(start(), 0) })
		expect(events).toHaveLength(count)
	})
})
