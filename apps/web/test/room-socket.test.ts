import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import {
	applyTurn,
	claimDam,
	initialState,
	legalTurns,
	outcome,
	presetRules,
} from "@damdaman/engine"
import type { GameState, PointId } from "@damdaman/engine"
import { ClientMsg, IllegalTurn, ServerMsg, StaleSeq } from "@damdaman/protocol"
import type { MatchView, RoomId, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import { matchLine } from "../src/app/result-line"
import { MatchEvent } from "../src/match/types"
import { RECONNECT_WINDOW_MS, RETRY_LAST_MS, RETRY_MS, roomSource } from "../src/net/room-socket"
import type { RoomSocketDeps } from "../src/net/room-socket"

const roomId = `rm_${"r".repeat(26)}` as RoomId
const encodeServer = Schema.encodeSync(Schema.fromJsonString(ServerMsg))
const decodeClient = Schema.decodeUnknownSync(Schema.fromJsonString(ClientMsg))
const client = ClientMsg.cases
const server = ServerMsg.cases

class FakeWebSocket {
	static all: Array<FakeWebSocket> = []
	readyState = 0
	sent: Array<string> = []
	onopen: (() => void) | null = null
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
	/** What the test sees the client send. */
	get sentMsgs() {
		return this.sent.map((text) => decodeClient(text))
	}
	open() {
		this.readyState = 1
		this.onopen?.()
	}
	receive(msg: ServerMsg) {
		this.receiveText(encodeServer(msg))
	}
	receiveText(data: string) {
		this.onmessage?.({ data })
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
	const delays: Array<number> = []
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
		clearTimeout: (handle) => void timers.delete(handle),
		now: () => now,
		document: Object.assign(visibility, doc),
	}
	const advance = (ms: number) => {
		const end = now + ms
		for (;;) {
			const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
			if (!due) {
				break
			}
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
		ws: () => FakeWebSocket.all.at(-1)!,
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
	banks: { A: 4_000_000, B: 300_000 },
	afkDeadline: null,
	drawOffer: null,
	status: "playing",
	stats: { kings: { A: 0, B: 0 }, dams: { A: 0, B: 0 } },
	startedAt: 900_000,
})

const start = () => initialState(setup.rules, "A")
const firstTurn = (game: GameState) => legalTurns(game)[0]!

/** What the Room broadcasts after it applies a turn. */
const turnPlayed = (game: GameState, seq: number): { msg: ServerMsg; after: GameState } => {
	const turn = firstTurn(game)
	const played = applyTurn(game, turn)
	if (!played.ok) {
		throw new Error("the test turn must be legal")
	}
	return {
		after: played.value.state,
		msg: server["game:turn_played"].make({
			seq,
			seat: turn.seat,
			path: turn.path,
			captured: played.value.captured,
			promoted: played.value.promoted,
			pendingDam: played.value.state.pendingDam,
			turnDeadline: 6_000_000,
			bank: 250_000,
		}),
	}
}

const open = (deps: RoomSocketDeps) => {
	const source = roomSource(roomId, deps)
	const events: Array<MatchEvent> = []
	const dispose = source.subscribe((event) => events.push(event))
	const ws = FakeWebSocket.all.at(-1)!
	ws.open()
	return { source, events, dispose, ws }
}

/** Fails every try, 4 s apart, until the source stops. */
const failUntilStopped = (t: ReturnType<typeof rig>) => {
	for (;;) {
		t.ws().drop()
		if (t.timers.size === 0) {
			return
		}
		t.advance(RETRY_LAST_MS)
	}
}

const kinds = (events: Array<MatchEvent>) => events.map((event) => event._tag)
const board = (game: GameState) =>
	JSON.stringify([...game.board].sort(([a], [b]) => a.localeCompare(b)))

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
		ws.receive(server["room:snapshot"].make({ view }))
		const snapshot = events.find(MatchEvent.$is("snapshot"))
		expect(snapshot).toMatchObject({ view: { seq: 0, roomId, you: "A" } })
		// The map came through the JSON wire form intact.
		expect(snapshot && "view" in snapshot && board(snapshot.view.game)).toBe(board(view.game))
	})

	test("a turn with seq + 1 is applied by the engine and played", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		const { msg, after } = turnPlayed(game, 1)
		ws.receive(msg)
		const played = events.at(-1)!
		expect(MatchEvent.$is("played")(played)).toBe(true)
		if (!MatchEvent.$is("played")(played)) {
			return
		}
		expect(played.view.seq).toBe(1)
		expect(played.view.turnDeadline).toBe(6_000_000)
		// The mover's bank, the increment included. The other seat's stays.
		expect(played.view.banks).toEqual({ A: 250_000, B: 300_000 })
		expect(board(played.view.game)).toBe(board(after))
		expect(played.step).toMatchObject({ kind: "turn", seat: "A" })
		expect(ws.sentMsgs).toEqual([])
	})

	test("a gap sends room:sync once and ignores messages until the snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		const second = turnPlayed(game, 2).msg // seq 1 was lost
		ws.receive(second)
		ws.receive(second)
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
		expect(kinds(events)).not.toContain("played")

		// Even a message that fits the old seq is ignored while waiting.
		ws.receive(turnPlayed(game, 1).msg)
		expect(kinds(events)).not.toContain("played")

		const first = turnPlayed(game, 1)
		const view = viewOf(first.after, 1)
		ws.receive(server["room:snapshot"].make({ view }))
		ws.receive(turnPlayed(first.after, 2).msg)
		expect(events.filter(MatchEvent.$is("played"))).toHaveLength(1)
		expect(ws.sentMsgs).toHaveLength(1)
	})

	test("a turn the engine disagrees with sends room:sync", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		const { msg } = turnPlayed(game, 1)
		if (!ServerMsg.guards["game:turn_played"](msg)) {
			throw new Error("unreachable")
		}
		ws.receive({ ...msg, promoted: !msg.promoted })
		expect(kinds(events)).not.toContain("played")
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])

		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		ws.receive({ ...msg, path: ["0,0", "0,1"] as never }) // not a legal turn
		expect(ws.sentMsgs).toHaveLength(2)
	})

	test("a frame that does not decode is logged and sends room:sync", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.receiveText("not json")
		ws.receiveText('{"_tag":"game:turn_played","seq":"one"}')
		expect(warn).toHaveBeenCalledTimes(2)
		expect(warn.mock.calls[0]![1]).toBe("not json")
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({}), client["room:sync"].make({})])
		expect(kinds(events)).toEqual(["connection", "snapshot"])
	})

	test("game:rejected maps to the store's rejection, and an error is only logged", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.receive(
			server["game:rejected"].make({ seq: 0, error: new IllegalTurn({ reason: "must_capture" }) }),
		)
		const rejected = events.at(-1)!
		expect(rejected).toEqual(
			MatchEvent.rejected({ error: new IllegalTurn({ reason: "must_capture" }) }),
		)
		ws.receive(server.error.make({ tag: "ParseError", message: "Not a valid room message" }))
		expect(warn).toHaveBeenCalledTimes(1)
		expect(events.at(-1)).toBe(rejected)
		expect(ws.sentMsgs).toEqual([])
	})

	test("a StaleSeq ahead of this client asks for a snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.receive(
			server["game:rejected"].make({ seq: 3, error: new StaleSeq({ expected: 3, got: 0 }) }),
		)
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
		expect(kinds(events)).not.toContain("rejected")
	})

	test("submitTurn and claimDam send the last seq", () => {
		const t = rig()
		const { source, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 4) }))
		const turn = firstTurn(game)
		source.submitTurn(turn.path)
		const points = ["0,0", "1,0"] as Array<PointId>
		source.claimDam(points)
		expect(ws.sentMsgs).toEqual([
			client["game:turn"].make({ seq: 4, path: turn.path }),
			client["game:claim_dam"].make({ seq: 4, points }),
		])
	})

	test("a draw offer sets the offer, and the next turn of the other seat drops it", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		ws.receive(server["game:draw_offered"].make({ seq: 1, by: "B" }))
		const offered = events.at(-1)!
		expect(MatchEvent.$is("updated")(offered)).toBe(true)
		expect(offered).toMatchObject({ view: { seq: 1, drawOffer: "B" } })
		ws.receive(turnPlayed(game, 2).msg) // A moves: the offer by B goes
		expect(MatchEvent.$is("played")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({ view: { seq: 2, drawOffer: null } })
	})

	test("follows a whole match, with DAM claims, and an engine end needs no second snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		let game = start()
		let seq = 0
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, seq) }))
		let claims = 0
		const kings = { A: 0, B: 0 }
		const dams = { A: 0, B: 0 }
		for (let ply = 0; outcome(game).kind === "ongoing"; ply++) {
			expect(ply).toBeLessThan(2000)
			if (game.pendingDam && ply % 2 === 0) {
				const { against, count } = game.pendingDam
				const points = [...game.board]
					.filter(([, stone]) => stone.seat === against)
					.slice(0, count)
					.map(([point]) => point)
				const claimed = claimDam(game, game.turn, points)
				if (!claimed.ok) {
					throw new Error("the test claim must be legal")
				}
				game = claimed.value
				ws.receive(server["game:dam_claimed"].make({ seq: ++seq, seat: game.turn, points }))
				claims++
				dams[game.turn]++
				if (outcome(game).kind !== "ongoing") {
					break
				}
			}
			const next = turnPlayed(game, ++seq)
			if (ServerMsg.guards["game:turn_played"](next.msg) && next.msg.promoted) {
				kings[next.msg.seat]++
			}
			ws.receive(next.msg)
			game = next.after
			const last = events.at(-1)!
			expect(MatchEvent.$is("played")(last)).toBe(true)
			if (MatchEvent.$is("played")(last)) {
				expect(board(last.view.game)).toBe(board(game))
			}
		}
		const before = events.length
		ws.receive(
			server["room:ended"].make({
				seq: seq + 1,
				summary: {
					roomId,
					setup,
					seats: { A: id("a"), B: id("b") },
					firstSeat: "A",
					result: { kind: "draw", reason: "agreed" },
					turns: game.ply,
					startedAt: 900_000,
					endedAt: 965_000,
				},
			}),
		)
		// No second snapshot or `ended` event: one `updated` view moves the clock to the Room's end time.
		expect(events).toHaveLength(before + 1)
		const settled = events.at(-1)
		expect(MatchEvent.$is("updated")(settled)).toBe(true)
		expect(MatchEvent.$is("updated")(settled) && matchLine(settled.view)).toBe(
			"Klasik, 10 stones, " + game.ply + " moves, 1:05",
		)
		expect(ws.sentMsgs).toEqual([])
		expect(claims).toBeGreaterThanOrEqual(0)
		const lastPlayed = events.filter(MatchEvent.$is("played")).at(-1)
		expect(lastPlayed).toMatchObject({ view: { status: "ended" } })
		// The fold counts kings and DAM calls the way the Room does.
		expect(lastPlayed).toMatchObject({ view: { stats: { kings, dams } } })
	})

	test("room:ended for a match the engine has not finished is an update", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.receive(
			server["room:ended"].make({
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
			}),
		)
		expect(MatchEvent.$is("ended")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({
			view: { seq: 1, status: "ended" },
			result: { kind: "win", winner: "B", reason: "resign" },
		})
	})

	test("room:ended with a timeout, a disconnect or an abort carries the result", () => {
		for (const result of [
			{ kind: "win", winner: "B", reason: "timeout" },
			{ kind: "win", winner: "A", reason: "disconnect" },
			{ kind: "aborted" },
		] as const) {
			const t = rig()
			const { events, ws } = open(t.deps)
			ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
			ws.receive(
				server["room:ended"].make({
					seq: 1,
					summary: {
						roomId,
						setup,
						seats: { A: id("a"), B: id("b") },
						firstSeat: "A",
						result,
						turns: 0,
						startedAt: 0,
						endedAt: 1,
					},
				}),
			)
			expect(MatchEvent.$is("ended")(events.at(-1))).toBe(true)
			expect(events.at(-1)).toMatchObject({ result })
			// The view's clock stops at the Room's end time, so the match length counts to it.
			expect(events.at(-1)).toMatchObject({ view: { serverNow: 1 } })
		}
	})
})

describe("room socket: still-there check", () => {
	test("a check and its answer fold into the view, and a turn clears a check", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		ws.receive(server["game:afk"].make({ seq: 1, seat: "A", deadline: 1_015_000 }))
		expect(MatchEvent.$is("updated")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({ view: { seq: 1, afkDeadline: 1_015_000 } })
		ws.receive(server["game:afk"].make({ seq: 2, seat: "A", deadline: null }))
		expect(MatchEvent.$is("updated")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({ view: { seq: 2, afkDeadline: null } })
		ws.receive(server["game:afk"].make({ seq: 3, seat: "A", deadline: 1_090_000 }))
		ws.receive(turnPlayed(game, 4).msg)
		expect(MatchEvent.$is("played")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({ view: { seq: 4, afkDeadline: null } })
	})

	test("a check that skips a seq resyncs", () => {
		const t = rig()
		const { ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.receive(server["game:afk"].make({ seq: 2, seat: "A", deadline: 1_015_000 }))
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
	})

	test("present sends game:present", () => {
		const t = rig()
		const { source, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		source.present()
		expect(ws.sentMsgs).toEqual([client["game:present"].make({})])
	})
})

describe("room socket: presence", () => {
	test("an away seat is folded into the view, with the deadline on this client's clock", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		// The Room's clock is 500 ms ahead of ours.
		ws.receive(
			server["room:snapshot"].make({ view: { ...viewOf(start(), 0), serverNow: 1_000_500 } }),
		)
		ws.receive(
			server["game:presence"].make({
				seq: 1,
				seat: "B",
				connected: false,
				reconnectDeadline: 1_060_500,
			}),
		)
		expect(MatchEvent.$is("presence")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({
			seat: "B",
			reconnectDeadline: 1_060_000,
			view: { seq: 1, seats: { A: { connected: true }, B: { connected: false } } },
		})
	})

	test("the seat coming back clears the deadline, and the next turn follows the bumped seq", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.receive(
			server["game:presence"].make({
				seq: 1,
				seat: "B",
				connected: false,
				reconnectDeadline: 2_000_000,
			}),
		)
		ws.receive(
			server["game:presence"].make({ seq: 2, seat: "B", connected: true, reconnectDeadline: null }),
		)
		expect(MatchEvent.$is("presence")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({
			reconnectDeadline: null,
			view: { seq: 2, seats: { B: { connected: true } } },
		})
		ws.receive(turnPlayed(start(), 3).msg)
		expect(MatchEvent.$is("played")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({ view: { seq: 3 } })
		expect(ws.sentMsgs).toEqual([])
	})

	test("a presence with a gap in seq asks for a snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		const before = events.length
		ws.receive(
			server["game:presence"].make({
				seq: 4,
				seat: "B",
				connected: false,
				reconnectDeadline: 2_000_000,
			}),
		)
		expect(events).toHaveLength(before)
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
	})
})

describe("room socket: reconnect", () => {
	test("retries after 0.5, 1, 2, then every 4 s, and gives up 60 s after the drop", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		let current = ws
		current.drop()
		const expected = [...RETRY_MS, RETRY_LAST_MS, RETRY_LAST_MS, RETRY_LAST_MS]
		for (const delay of expected) {
			expect(t.delays.at(-1)).toBe(delay)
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
		expect(events.at(-1)).toEqual(MatchEvent.connection({ state: { kind: "closed", why: "lost" } }))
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
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		ws.drop()
		t.advance(500)
		t.ws().drop()
		t.advance(1000)
		t.ws().open()
		expect(events.at(-1)).toEqual(MatchEvent.connection({ state: { kind: "reconnecting" } })) // open alone is not enough
		t.ws().receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		expect(events.map((event) => event._tag).slice(-2)).toEqual(["connection", "snapshot"])
		expect(events.at(-2)).toEqual(MatchEvent.connection({ state: { kind: "live" } }))
		t.advance(50_000) // far past 60 s since the first drop
		t.ws().drop()
		expect(t.delays.at(-1)).toBe(500)
		expect(events.at(-1)).toEqual(MatchEvent.connection({ state: { kind: "reconnecting" } }))
	})

	test("a reconnect gets a snapshot, and the board after it is the Room's", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		const game = start()
		ws.receive(server["room:snapshot"].make({ view: viewOf(game, 0) }))
		const { msg, after } = turnPlayed(game, 1)
		ws.receive(msg)
		ws.drop()
		t.advance(500)
		const again = t.ws()
		again.open()
		again.receive(server["room:snapshot"].make({ view: viewOf(after, 1) }))
		expect(MatchEvent.$is("snapshot")(events.at(-1))).toBe(true)
		expect(events.at(-1)).toMatchObject({ view: { seq: 1 } })
		// The fold starts again from the snapshot.
		again.receive(turnPlayed(after, 2).msg)
		expect(events.at(-1)!._tag).toBe("played")
	})

	test("a socket the Room closes right after the upgrade (1011) does not reset the schedule", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.drop(1011)
		const delays: Array<number> = []
		for (;;) {
			delays.push(t.delays.at(-1)!)
			t.advance(delays.at(-1)!)
			t.ws().open()
			t.ws().drop(1011) // accepted, then closed: no snapshot
			if (t.timers.size === 0) {
				break
			}
		}
		expect(delays.slice(0, 5)).toEqual([...RETRY_MS, RETRY_LAST_MS, RETRY_LAST_MS])
		expect(events.at(-1)).toEqual(MatchEvent.connection({ state: { kind: "closed", why: "lost" } }))
		expect(delays.length).toBeLessThan(20)
	})

	for (const [code, why] of [
		[4001, "replaced"],
		[4003, "no_seat"],
		[4029, "rate_limited"],
	] as const) {
		test(`close ${code} stops with a reason and never retries`, () => {
			const t = rig()
			const { events, ws } = open(t.deps)
			ws.drop(code)
			expect(events.at(-1)).toEqual(MatchEvent.connection({ state: { kind: "closed", why } }))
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
		ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		t.hide()
		expect(ws.sentMsgs).toEqual([])
		t.show()
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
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
		second.ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		expect(events).toHaveLength(count)
	})
})

describe("room socket: rematch", () => {
	const endedBy = (seq: number) =>
		server["room:ended"].make({
			seq,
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
	/** A socket that has the snapshot and the end of a match, at seq 1. */
	const afterEnd = () => {
		const t = rig()
		const opened = open(t.deps)
		opened.ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 0) }))
		opened.ws.receive(endedBy(1))
		return { t, ...opened }
	}

	test("room:rematch_state with the seq of the end is passed on, the deadline on this client's clock", () => {
		const { events, ws } = afterEnd()
		ws.receive(server["room:rematch_state"].make({ seq: 1, ready: ["B"], deadline: 1_015_000 }))
		expect(events.at(-1)).toEqual(
			MatchEvent.rematch({ ready: ["B"], deadline: 1_015_000, closed: false }),
		)
	})

	test("the deadline shifts by the clock offset of the snapshot", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		// The Room's clock is 2 s ahead of this one.
		ws.receive(
			server["room:snapshot"].make({ view: { ...viewOf(start(), 0), serverNow: 1_002_000 } }),
		)
		ws.receive(endedBy(1))
		ws.receive(server["room:rematch_state"].make({ seq: 1, ready: [], deadline: 1_017_000 }))
		expect(events.at(-1)).toEqual(
			MatchEvent.rematch({ ready: [], deadline: 1_015_000, closed: false }),
		)
	})

	test("a deadline that is already now says the window is closed: that is how a Back to lobby arrives", () => {
		const { events, ws } = afterEnd()
		ws.receive(server["room:rematch_state"].make({ seq: 1, ready: ["A"], deadline: 1_000_000 }))
		expect(events.at(-1)).toEqual(
			MatchEvent.rematch({ ready: ["A"], deadline: 1_000_000, closed: true }),
		)
	})

	test("a rematch_state from before the end is ignored, and one from the future asks for a snapshot", () => {
		const { events, ws } = afterEnd()
		const before = events.length
		ws.receive(server["room:rematch_state"].make({ seq: 0, ready: ["A"], deadline: 1_015_000 }))
		expect(events).toHaveLength(before)
		expect(ws.sentMsgs).toEqual([])
		ws.receive(server["room:rematch_state"].make({ seq: 2, ready: ["A"], deadline: 1_015_000 }))
		expect(events).toHaveLength(before)
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
	})

	test("the state that follows a snapshot of an ended match is applied", () => {
		const t = rig()
		const { events, ws } = open(t.deps)
		ws.receive(server["room:snapshot"].make({ view: { ...viewOf(start(), 4), status: "ended" } }))
		ws.receive(server["room:rematch_state"].make({ seq: 4, ready: ["A"], deadline: 1_009_000 }))
		expect(events.at(-1)).toEqual(
			MatchEvent.rematch({ ready: ["A"], deadline: 1_009_000, closed: false }),
		)
	})

	test("room:moved passes the new room on, even while a resync waits for its snapshot", () => {
		const { events, ws } = afterEnd()
		ws.receive(
			server["game:presence"].make({
				seq: 9,
				seat: "B",
				connected: false,
				reconnectDeadline: null,
			}),
		)
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
		const next = `rm_${"n".repeat(26)}` as RoomId
		ws.receive(server["room:moved"].make({ newRoomId: next }))
		expect(events.at(-1)).toEqual(MatchEvent.moved({ roomId: next }))
	})

	test("room:titles has no seq: no resync, and the next message still follows the last one", () => {
		const { events, ws } = afterEnd()
		ws.receive(server["room:titles"].make({ unlocked: ["jago"] }))
		expect(events.at(-1)).toEqual(MatchEvent.titles({ unlocked: ["jago"] }))
		ws.receive(
			server["game:presence"].make({
				seq: 9,
				seat: "B",
				connected: false,
				reconnectDeadline: null,
			}),
		)
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
		// And while that resync waits for its snapshot.
		ws.receive(server["room:titles"].make({ unlocked: ["kebal"] }))
		expect(events.at(-1)).toEqual(MatchEvent.titles({ unlocked: ["kebal"] }))
		expect(ws.sentMsgs).toEqual([client["room:sync"].make({})])
	})

	test("an error RematchClosed is an event, not a console warning; any other error is still warned", () => {
		const { events, ws } = afterEnd()
		ws.receive(server.error.make({ tag: "RematchClosed", message: "closed" }))
		expect(events.at(-1)).toEqual(MatchEvent.rematchClosed())
		expect(warn).not.toHaveBeenCalled()
		ws.receive(server.error.make({ tag: "ParseError", message: "bad" }))
		expect(warn).toHaveBeenCalledTimes(1)
	})

	test("rematch() and leave() send room:rematch and room:leave", () => {
		const { source, ws } = afterEnd()
		source.rematch()
		source.leave()
		expect(ws.sentMsgs).toEqual([client["room:rematch"].make({}), client["room:leave"].make({})])
	})
})

describe("room socket: resign and draw offers", () => {
	/** A socket that has a snapshot at seq 3. */
	const seated = () => {
		const t = rig()
		const opened = open(t.deps)
		opened.ws.receive(server["room:snapshot"].make({ view: viewOf(start(), 3) }))
		return opened
	}

	test("resign, offer and answer send their messages with the last seq", () => {
		const { source, ws } = seated()
		source.resign()
		source.offerDraw()
		source.answerDraw(true)
		source.answerDraw(false)
		expect(ws.sentMsgs).toEqual([
			client["game:resign"].make({ seq: 3 }),
			client["game:offer_draw"].make({ seq: 3 }),
			client["game:answer_draw"].make({ seq: 3, accept: true }),
			client["game:answer_draw"].make({ seq: 3, accept: false }),
		])
	})

	test("the seq follows the view: after a draw offer it is one more", () => {
		const { source, ws } = seated()
		ws.receive(server["game:draw_offered"].make({ seq: 4, by: "B" }))
		source.answerDraw(true)
		expect(ws.sentMsgs).toEqual([client["game:answer_draw"].make({ seq: 4, accept: true })])
	})

	test("nothing is sent before the first snapshot", () => {
		const t = rig()
		const { source, ws } = open(t.deps)
		source.resign()
		source.offerDraw()
		source.answerDraw(true)
		expect(ws.sentMsgs).toEqual([])
	})
})
