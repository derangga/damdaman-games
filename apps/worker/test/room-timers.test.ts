import { describe, expect, test } from "bun:test"
import { initialState, legalTurns } from "@damdaman/engine"
import { ClientMsg, OPENING_MS, ServerMsg, START_SECONDS } from "@damdaman/protocol"
import { Option } from "effect"
import { CLOSE, REMATCH_SECONDS } from "../src/domain/room.ts"
import { alice, budi, carol, messages, roomHarness, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"

const client = ClientMsg.cases
const SECOND = 1000

const ended = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["room:ended"])
const presences = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["game:presence"])

/** A Room set up and waiting, with the harness around it. */
const waiting = async (options: Parameters<typeof roomHarness>[0] = {}) => {
	const h = roomHarness(options)
	const room = await h.build()
	await room.init()
	return { h, room }
}

/** Both seats connected: the match is playing, seat A to move. */
const playing = async (options: Parameters<typeof roomHarness>[0] = {}) => {
	const { h, room } = await waiting(options)
	const a = await room.connect(alice)
	const b = await room.connect(budi)
	await h.clock.advance(OPENING_MS)
	return { h, room, a, b }
}

/** The deadline rows, less the still-there ones, which "the still-there check" tests on their own. */
const rows = (h: { sqlite: { query: (sql: string) => { all: () => Array<unknown> } } }) =>
	h.sqlite
		.query("SELECT kind, seat, at FROM deadlines WHERE kind NOT LIKE 'afk_%' ORDER BY at")
		.all()

const status = (h: { sqlite: { query: (sql: string) => { get: () => unknown } } }) =>
	(h.sqlite.query("SELECT status FROM meta").get() as { status: string }).status
const outbox = (h: { sqlite: { query: (sql: string) => { all: () => Array<unknown> } } }) =>
	h.sqlite.query("SELECT room_id FROM outbox").all()
/** The rows of the match history in D1. */
const saved = (h: { d1: { sqlite: { query: (sql: string) => { all: () => Array<unknown> } } } }) =>
	h.d1.sqlite.query("SELECT room_id FROM matches").all()
/** What an ended match leaves in `deadlines` once D1 has the summary: the rematch window, 15 s after the end. */
const rematchRow = (h: { clock: { now: number } }) => ({
	kind: "rematch",
	seat: "",
	at: h.clock.now + REMATCH_SECONDS * SECOND,
})

describe("the start deadline", () => {
	test("init sets it to 20 s and the alarm to it", async () => {
		const { h } = await waiting()
		expect(rows(h)).toEqual([{ kind: "start", seat: "", at: h.clock.now + START_SECONDS * SECOND }])
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + 20 * SECOND))
	})

	test("a seat that never came: the match ends as aborted, and the room closes with no rematch window", async () => {
		const { h, room } = await waiting()
		const a = await room.connect(alice)
		await h.clock.advance(START_SECONDS * SECOND)
		await room.alarm()
		expect(status(h)).toBe("closed")
		expect(ended(a).map((m) => m.summary.result)).toEqual([{ kind: "aborted" }])
		expect(messages(a).filter(ServerMsg.guards["room:rematch_state"]).at(-1)!.deadline).toBe(
			h.clock.now,
		)
		expect(h.users.calls.map(({ method, userId }) => `${method} ${userId}`).sort()).toEqual([
			`release ${alice}`,
			`release ${budi}`,
		])
		expect(rows(h)).toEqual([{ kind: "cleanup", seat: "", at: expect.any(Number) }])
		expect(outbox(h)).toHaveLength(0)
		expect(saved(h)).toHaveLength(1)
	})

	test("an alarm before the deadline does nothing and keeps the alarm", async () => {
		const { h, room } = await waiting()
		const start = h.clock.now + START_SECONDS * SECOND
		await h.clock.advance(START_SECONDS * SECOND - 1)
		await room.alarm()
		expect(status(h)).toBe("waiting")
		expect(h.alarm.at()).toEqual(Option.some(start))
	})

	test("the second seat drops it and starts the turn deadline, in one step", async () => {
		const { h, room } = await waiting()
		await room.connect(alice)
		await h.clock.advance(5 * SECOND)
		await room.connect(budi)
		const turn = h.clock.now + 30 * SECOND + OPENING_MS
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: turn }])
		expect(h.alarm.at()).toEqual(Option.some(turn))
	})

	test("a start deadline left behind after play began does nothing", async () => {
		const { h, room } = await playing()
		h.sqlite
			.query("INSERT INTO deadlines (kind, seat, at) VALUES ('start', '', ?)")
			.run(h.clock.now)
		await room.alarm()
		expect(status(h)).toBe("playing")
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: h.clock.now + 30 * SECOND }])
	})
})

describe("the turn deadline", () => {
	test("the seat to move loses by timeout", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(30 * SECOND)
		await room.alarm()
		expect(status(h)).toBe("ended")
		const result = { kind: "win", winner: "B", reason: "timeout" } as const
		expect(ended(a).map((m) => m.summary.result)).toEqual([result])
		expect(ended(b).map((m) => m.summary.result)).toEqual([result])
		expect(rows(h)).toEqual([rematchRow(h)])
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + REMATCH_SECONDS * SECOND))
	})

	test("a move replaces it: the old time does nothing, the new one counts", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(10 * SECOND)
		const turn = legalTurns(initialState(setup.rules, "A"))[0]!
		await room.send(a, client["game:turn"].make({ seq: 0, path: turn.path }))
		const next = h.clock.now + 30 * SECOND
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: next }])
		expect(h.alarm.at()).toEqual(Option.some(next))

		// The old deadline (30 s after the start) passes, and a late alarm finds nothing due.
		await h.clock.advance(20 * SECOND)
		await room.alarm()
		expect(status(h)).toBe("playing")
		expect(ended(b)).toHaveLength(0)

		// Now B, who is to move, runs out.
		await h.clock.advance(10 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "A", reason: "timeout" },
		])
	})

	test("a row that the saved turn deadline does not back is written again, and nothing ends", async () => {
		const { h, room } = await playing()
		const saved = h.clock.now + 30 * SECOND
		h.sqlite.query("UPDATE deadlines SET at = ? WHERE kind = 'turn'").run(h.clock.now - 1)
		await room.alarm()
		expect(status(h)).toBe("playing")
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: saved }])
		expect(h.alarm.at()).toEqual(Option.some(saved))
	})

	test("a turn row in a match that is not playing is dropped", async () => {
		const { h, room } = await waiting()
		h.sqlite.query("INSERT INTO deadlines (kind, seat, at) VALUES ('turn', '', ?)").run(h.clock.now)
		await room.alarm()
		expect(status(h)).toBe("waiting")
		expect(rows(h)).toHaveLength(1) // only the start deadline is left
	})
})

describe("the reconnect deadline", () => {
	test("a socket that closes starts it, tells the other seat, and moves the alarm up", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 10 })
		await room.drop(a)
		const deadline = h.clock.now + 10 * SECOND
		expect(presences(b)).toEqual([
			ServerMsg.cases["game:presence"].make({
				seq: 1,
				seat: "A",
				connected: false,
				reconnectDeadline: deadline,
			}),
		])
		expect(rows(h)).toEqual([
			{ kind: "reconnect", seat: "A", at: deadline },
			{ kind: "turn", seat: "", at: h.clock.now + 30 * SECOND },
		])
		expect(h.alarm.at()).toEqual(Option.some(deadline))
	})

	test("the away seat loses by disconnect when the time passes", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 10 })
		await room.drop(a)
		await h.clock.advance(10 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "disconnect" },
		])
		expect(rows(h)).toEqual([rematchRow(h)])
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + REMATCH_SECONDS * SECOND))
	})

	test("a reconnect clears it and tells the other seat, with the next seq", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 10 })
		await room.drop(a)
		await h.clock.advance(5 * SECOND)
		const again = await room.connect(alice)
		expect(presences(b).at(-1)).toEqual(
			ServerMsg.cases["game:presence"].make({
				seq: 2,
				seat: "A",
				connected: true,
				reconnectDeadline: null,
			}),
		)
		// The new socket hears the snapshot at the same seq, and no presence.
		expect(messages(again).map((m) => m._tag)).toEqual(["room:snapshot"])
		expect(messages(again).filter(ServerMsg.guards["room:snapshot"])[0]!.view.seq).toBe(2)
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: expect.any(Number) }])
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + 25 * SECOND))

		// The old reconnect time passes: nothing ends.
		await h.clock.advance(10 * SECOND)
		await room.alarm()
		expect(status(h)).toBe("playing")
	})

	test("a reconnect that has no deadline sends nothing", async () => {
		const { room, b } = await playing()
		await room.connect(alice)
		expect(presences(b)).toEqual([])
	})

	test("a reconnect deadline whose seat is back is dropped by the alarm", async () => {
		const { h, room } = await playing()
		h.sqlite
			.query("INSERT INTO deadlines (kind, seat, at) VALUES ('reconnect', 'A', ?)")
			.run(h.clock.now)
		await room.alarm()
		expect(status(h)).toBe("playing")
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: h.clock.now + 30 * SECOND }])
	})

	test("a socket that a newer one replaced (4001) starts no deadline", async () => {
		const { h, room, b } = await playing()
		const first = await room.connect(alice)
		const second = await room.connect(alice)
		expect(first.ws.closed?.code).toBe(CLOSE.replaced)
		await room.drop(first, CLOSE.replaced)
		expect(rows(h)).toEqual([{ kind: "turn", seat: "", at: h.clock.now + 30 * SECOND }])
		expect(presences(b)).toEqual([])
		// The newer one dropping is a real absence.
		await room.drop(second)
		expect(rows(h).map((row) => (row as { kind: string }).kind)).toContain("reconnect")
	})

	test("a seat that left before play began gets its reconnect deadline when the match starts", async () => {
		const { h, room } = await waiting({ reconnectSeconds: 10 })
		const a = await room.connect(alice)
		await room.drop(a)
		expect(rows(h)).toEqual([{ kind: "start", seat: "", at: expect.any(Number) }])
		await h.clock.advance(5 * SECOND)
		const b = await room.connect(budi)
		const deadline = h.clock.now + 10 * SECOND
		expect(rows(h)).toEqual([
			{ kind: "reconnect", seat: "A", at: deadline },
			{ kind: "turn", seat: "", at: h.clock.now + 30 * SECOND + OPENING_MS },
		])
		expect(h.alarm.at()).toEqual(Option.some(deadline))
		expect(messages(b).filter(ServerMsg.guards["room:snapshot"])[0]!.view.seq).toBe(1)
		await h.clock.advance(10 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "disconnect" },
		])
	})

	test("a repeated close does not push the deadline later or bump seq again", async () => {
		const { h, room, b } = await playing({ reconnectSeconds: 20 })
		const first = await room.connect(alice)
		const second = await room.connect(alice)
		await room.drop(second)
		const held = rows(h)
		await h.clock.advance(5 * SECOND)
		// The replaced socket closes after its replacement has gone.
		await room.drop(first, CLOSE.replaced)
		expect(rows(h)).toEqual(held)
		expect(presences(b)).toHaveLength(1)
		expect((h.sqlite.query("SELECT seq FROM state").get() as { seq: number }).seq).toBe(1)
	})

	test("a socket of a user with no seat, or in a waiting match, starts nothing", async () => {
		const { h, room } = await waiting()
		const a = await room.connect(alice)
		await room.drop(a)
		const stranger = await room.connect(carol)
		await room.drop(stranger, CLOSE.noSeat)
		expect(rows(h)).toEqual([{ kind: "start", seat: "", at: expect.any(Number) }])
	})

	test("a drop after the match ended starts nothing", async () => {
		const { h, room, a } = await playing()
		await h.clock.advance(30 * SECOND)
		await room.alarm()
		await room.drop(a)
		expect(rows(h)).toEqual([rematchRow(h)])
	})
})

describe("a late or repeated alarm", () => {
	test("firing twice changes nothing the second time", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(30 * SECOND)
		await room.alarm()
		const before = { a: a.ws.sent.length, b: b.ws.sent.length, saved: saved(h) }
		await room.alarm()
		expect({ a: a.ws.sent.length, b: b.ws.sent.length, saved: saved(h) }).toEqual(before)
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + REMATCH_SECONDS * SECOND))
	})

	test("a turn and a reconnect both due: the earlier one ends the match, once", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 20 })
		await room.drop(a)
		await h.clock.advance(40 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "disconnect" },
		])
		expect(saved(h)).toHaveLength(1)
		expect(rows(h)).toEqual([rematchRow(h)])
	})

	test("an alarm with no deadline due keeps the alarm at the earliest one", async () => {
		const { h, room } = await playing()
		await room.alarm()
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + 30 * SECOND))
	})
})

describe("an action that arrives after the turn deadline", () => {
	test("a turn after the deadline, before the alarm, times the mover out and is not applied", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(32 * SECOND)
		const turn = legalTurns(initialState(setup.rules, "A"))[0]!
		await room.send(a, client["game:turn"].make({ seq: 0, path: turn.path }))
		const result = { kind: "win", winner: "B", reason: "timeout" } as const
		expect(ended(a).map((m) => m.summary.result)).toEqual([result])
		expect(ended(b).map((m) => m.summary.result)).toEqual([result])
		expect(h.sqlite.query("SELECT * FROM moves").all()).toEqual([])
		expect(status(h)).toBe("ended")
		expect(rows(h)).toEqual([rematchRow(h)])
		// The late alarm that follows finds nothing to do.
		await room.alarm()
		expect(saved(h)).toHaveLength(1)
	})

	test("a DAM claim after the deadline times the mover out too", async () => {
		const { h, room, b } = await playing()
		await h.clock.advance(30 * SECOND)
		await room.send(b, client["game:claim_dam"].make({ seq: 0, points: [] }))
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "timeout" },
		])
	})

	test("a turn just before the deadline is still played", async () => {
		const { h, room, a } = await playing()
		await h.clock.advance(30 * SECOND - 1)
		const turn = legalTurns(initialState(setup.rules, "A"))[0]!
		await room.send(a, client["game:turn"].make({ seq: 0, path: turn.path }))
		expect(status(h)).toBe("playing")
		expect(h.sqlite.query("SELECT * FROM moves").all()).toHaveLength(1)
	})
})
