import { describe, expect, test } from "bun:test"
import { legalTurns } from "@damdaman/engine"
import type { GameState } from "@damdaman/engine"
import {
	CLOCK,
	ClientMsg,
	GameState as GameStateSchema,
	OPENING_MS,
	ServerMsg,
} from "@damdaman/protocol"
import { Option, Schema } from "effect"
import { alice, budi, messages, roomHarness } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"

const client = ClientMsg.cases
const SECOND = 1000
const GameJson = Schema.fromJsonString(GameStateSchema)

/** Both seats connected just now, the opening scene still on screen. The real clock: 5+5, asked after 60 s, 15 s to answer. */
const connected = async (options: Parameters<typeof roomHarness>[0] = {}) => {
	const h = roomHarness({ ...CLOCK, ...options })
	const room = await h.build()
	await room.init()
	const a = await room.connect(alice)
	const b = await room.connect(budi)
	const game = (): GameState =>
		Schema.decodeUnknownSync(GameJson)(
			(h.sqlite.query("SELECT game FROM state").get() as { game: string }).game,
		)
	/** The first legal turn of the seat to move, sent from its socket. */
	const move = () => {
		const state = game()
		const turn = legalTurns(state)[0]!
		const seq = (h.sqlite.query("SELECT seq FROM state").get() as { seq: number }).seq
		return room.send(state.turn === "A" ? a : b, client["game:turn"].make({ seq, path: turn.path }))
	}
	return { h, room, a, b, game, move }
}

/** `connected`, with the opening scene over: the match is playing, seat A to move, on a full bank. */
const playing = async (options: Parameters<typeof roomHarness>[0] = {}) => {
	const t = await connected(options)
	await t.h.clock.advance(OPENING_MS)
	return t
}

const rows = (h: { sqlite: { query: (sql: string) => { all: () => Array<unknown> } } }) =>
	h.sqlite.query("SELECT kind, seat, at FROM deadlines ORDER BY at").all()
const afkRows = (h: { sqlite: { query: (sql: string) => { all: () => Array<unknown> } } }) =>
	h.sqlite.query("SELECT kind, at FROM deadlines WHERE kind LIKE 'afk_%'").all()
const banks = (h: { sqlite: { query: (sql: string) => { all: () => Array<unknown> } } }) =>
	h.sqlite.query("SELECT seat, bank_ms FROM clock ORDER BY seat").all()
const status = (h: { sqlite: { query: (sql: string) => { get: () => unknown } } }) =>
	(h.sqlite.query("SELECT status FROM meta").get() as { status: string }).status

const played = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["game:turn_played"])
const afks = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["game:afk"])
const ended = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["room:ended"])
const snapshot = (socket: FakeSocket) =>
	messages(socket).filter(ServerMsg.guards["room:snapshot"]).at(-1)!.view

describe("the bank", () => {
	test("the match starts with a full bank for the seat to move", async () => {
		const { h, b } = await playing()
		expect(snapshot(b)).toMatchObject({
			turnDeadline: h.clock.now + 300 * SECOND,
			banks: { A: 300 * SECOND, B: 300 * SECOND },
		})
		expect(banks(h)).toEqual([])
	})

	test("a move spends the mover's time and adds the increment, and the next seat runs on its own bank", async () => {
		const { h, a, move } = await playing()
		await h.clock.advance(20 * SECOND)
		await move()
		expect(played(a).at(-1)).toMatchObject({
			bank: 285 * SECOND,
			turnDeadline: h.clock.now + 300 * SECOND,
		})
		expect(banks(h)).toEqual([{ seat: "A", bank_ms: 285 * SECOND }])

		await h.clock.advance(10 * SECOND)
		await move()
		// B's turn ran 10 s. A starts again from the 285 s it kept.
		expect(played(a).at(-1)).toMatchObject({
			bank: 295 * SECOND,
			turnDeadline: h.clock.now + 285 * SECOND,
		})
		expect(banks(h)).toEqual([
			{ seat: "A", bank_ms: 285 * SECOND },
			{ seat: "B", bank_ms: 295 * SECOND },
		])
	})

	test("a fast move grows the bank past the start", async () => {
		const { h, a, move } = await playing()
		await h.clock.advance(2 * SECOND)
		await move()
		expect(played(a).at(-1)!.bank).toBe(303 * SECOND)
	})

	test("the snapshot shows what each seat has left now", async () => {
		const { h, room, move } = await playing()
		await h.clock.advance(20 * SECOND)
		await move()
		await h.clock.advance(30 * SECOND)
		const again = await room.connect(alice)
		expect(snapshot(again).banks).toEqual({ A: 285 * SECOND, B: 270 * SECOND })
	})

	test("the seat to move loses by timeout when its bank runs out", async () => {
		const { h, room, a, b, move } = await playing({ afkCheckSeconds: 1000 })
		await h.clock.advance(20 * SECOND)
		await move()
		await h.clock.advance(10 * SECOND)
		await move()
		// A has 285 s. One ms short of that, nothing happens.
		await h.clock.advance(285 * SECOND - 1)
		await room.alarm()
		expect(status(h)).toBe("playing")
		await h.clock.advance(1)
		await room.alarm()
		const result = { kind: "win", winner: "B", reason: "timeout" } as const
		expect(ended(a).map((m) => m.summary.result)).toEqual([result])
		expect(ended(b).map((m) => m.summary.result)).toEqual([result])
	})

	test("a disconnect with the default lengths ends the match before the bank does", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 60 })
		await room.drop(a)
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "disconnect" },
		])
	})

	test("a bank that runs out while the player is away ends the match by timeout first", async () => {
		const { h, room, a, b, move } = await playing({ reconnectSeconds: 60, afkCheckSeconds: 1000 })
		await h.clock.advance(250 * SECOND)
		await move()
		// A has 55 s left and drops on its next turn, so the bank ends before the reconnect window.
		await move()
		await room.drop(a)
		await h.clock.advance(55 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "timeout" },
		])
	})
})

describe("the opening scene", () => {
	test("the first turn deadline and the first ask wait for it", async () => {
		const { h } = await connected()
		expect(h.sqlite.query("SELECT turn_deadline FROM state").get()).toEqual({
			turn_deadline: h.clock.now + 300 * SECOND + OPENING_MS,
		})
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND + OPENING_MS }])
	})

	test("a first move made during it leaves a full bank and the increment, not more", async () => {
		const { h, a, move } = await connected()
		await h.clock.advance(SECOND)
		await move()
		expect(played(a).at(-1)!.bank).toBe(305 * SECOND)
		expect(banks(h)).toEqual([{ seat: "A", bank_ms: 305 * SECOND }])
	})

	test("a snapshot before the first move never reports more than a full bank", async () => {
		const { b } = await connected()
		expect(snapshot(b).banks).toEqual({ A: 300 * SECOND, B: 300 * SECOND })
	})
})

describe("a Room from before the bank clock", () => {
	test("finishes: the seat to move keeps its old deadline, then gets a full bank like the other seat", async () => {
		const { h, a, game, move } = await playing()
		// What an old Room holds mid-match: a 30 s turn deadline, no banks and no still-there rows.
		h.sqlite.run("UPDATE state SET game = ?", [Schema.encodeSync(GameJson)({ ...game(), ply: 12 })])
		const deadline = h.clock.now + 30 * SECOND
		h.sqlite.run("DELETE FROM deadlines WHERE kind LIKE 'afk_%'")
		h.sqlite.run("UPDATE state SET turn_deadline = ?", [deadline])
		h.sqlite.run("UPDATE deadlines SET at = ? WHERE kind = 'turn'", [deadline])
		await h.clock.advance(10 * SECOND)
		await move()
		expect(played(a).at(-1)).toMatchObject({
			// Not the 25 s left of the old turn: that would leave this seat short for the rest of the match.
			bank: 300 * SECOND,
			turnDeadline: h.clock.now + 300 * SECOND,
		})
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
	})
})

describe("the still-there check", () => {
	test("the match start sets the ask 60 s out", async () => {
		const { h } = await playing()
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
	})

	test("60 s with no move asks the seat to move, and both seats hear it", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		const check = ServerMsg.cases["game:afk"].make({
			seq: 1,
			seat: "A",
			deadline: h.clock.now + 15 * SECOND,
		})
		expect(afks(a)).toEqual([check])
		expect(afks(b)).toEqual([check])
		expect(afkRows(h)).toEqual([{ kind: "afk_answer", at: h.clock.now + 15 * SECOND }])
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + 15 * SECOND))
		// A socket that opens now sees the check in its snapshot.
		expect(snapshot(await room.connect(budi)).afkDeadline).toBe(h.clock.now + 15 * SECOND)
	})

	test("an answer ends the check, tells both seats, and the next ask waits 60 s again", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		await h.clock.advance(5 * SECOND)
		await room.send(a, client["game:present"].make({}))
		const answered = ServerMsg.cases["game:afk"].make({ seq: 2, seat: "A", deadline: null })
		expect(afks(a).at(-1)).toEqual(answered)
		expect(afks(b).at(-1)).toEqual(answered)
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
		// The answer time passes: nothing ends.
		await h.clock.advance(15 * SECOND)
		await room.alarm()
		expect(status(h)).toBe("playing")
		expect(snapshot(await room.connect(budi)).afkDeadline).toBeNull()
	})

	test("no answer: the seat to move loses as abandoned, and no still-there row is left", async () => {
		const { h, room, a, b } = await playing()
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		await h.clock.advance(15 * SECOND)
		await room.alarm()
		const result = { kind: "win", winner: "B", reason: "abandoned" } as const
		expect(ended(a).map((m) => m.summary.result)).toEqual([result])
		expect(ended(b).map((m) => m.summary.result)).toEqual([result])
		expect(afkRows(h)).toEqual([])
		expect(rows(h).map((row) => (row as { kind: string }).kind)).toEqual(["rematch"])
	})

	test("a move clears a waiting check, and the old answer time does nothing", async () => {
		const { h, room, move } = await playing()
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		await move()
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
		await h.clock.advance(15 * SECOND)
		await room.alarm()
		expect(status(h)).toBe("playing")
	})

	test("the next turn waits a full 60 s from its own start", async () => {
		const { h, room, b, move } = await playing()
		await h.clock.advance(50 * SECOND)
		await move()
		await h.clock.advance(50 * SECOND)
		await room.alarm()
		expect(afks(b)).toEqual([])
		await h.clock.advance(10 * SECOND)
		await room.alarm()
		expect(afks(b).map((m) => m.seat)).toEqual(["B"])
	})

	test("an answer from the other seat, or with no check waiting, changes nothing", async () => {
		const { h, room, a, b } = await playing()
		await room.send(a, client["game:present"].make({}))
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		await room.send(b, client["game:present"].make({}))
		expect(afkRows(h)).toEqual([{ kind: "afk_answer", at: h.clock.now + 15 * SECOND }])
		expect(afks(a)).toHaveLength(1)
	})

	test("a seat that drops after it was asked is not ended by the answer time: the reconnect deadline covers it", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 60 })
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		await room.drop(a)
		await h.clock.advance(15 * SECOND)
		await room.alarm()
		expect(status(h)).toBe("playing")
		expect(afks(b).at(-1)).toMatchObject({ seat: "A", deadline: null })
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
		// The reconnect window still ends it.
		await h.clock.advance(45 * SECOND)
		await room.alarm()
		expect(ended(b).map((m) => m.summary.result)).toEqual([
			{ kind: "win", winner: "B", reason: "disconnect" },
		])
	})

	test("a repeated answer changes nothing and sends nothing", async () => {
		const { h, room, a } = await playing()
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		await room.send(a, client["game:present"].make({}))
		const sent = afks(a).length
		const held = afkRows(h)
		await room.send(a, client["game:present"].make({}))
		expect(afks(a)).toHaveLength(sent)
		expect(afkRows(h)).toEqual(held)
	})

	test("a seat to move with no socket is not asked: the reconnect deadline covers it", async () => {
		const { h, room, a, b } = await playing({ reconnectSeconds: 120 })
		await room.drop(a)
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		expect(afks(b)).toEqual([])
		expect(afkRows(h)).toEqual([{ kind: "afk_ask", at: h.clock.now + 60 * SECOND }])
		expect(status(h)).toBe("playing")
	})
})
