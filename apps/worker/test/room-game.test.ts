import { describe, expect, test } from "bun:test"
import {
	applyTurn,
	customRules,
	initialState,
	legalTurns,
	outcome,
	positionKey,
	type GameState,
	type PointId,
	type RulesConfig,
	type Seat,
	type Turn,
} from "@damdaman/engine"
import { GameState as GameStateSchema, MatchSummary } from "@damdaman/protocol"
import { Schema } from "effect"
import { alice, budi, messages, roomHarness, seats, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"

const GameJson = Schema.fromJsonString(GameStateSchema)
const SummaryJson = Schema.fromJsonString(MatchSummary)

const points = (...p: string[]) => p as PointId[]

/** A hand-built position: the stones of each seat, `turn` to move. A point written with a trailing `*` holds a king. */
const position = (
	stones: { A?: string[]; B?: string[] },
	options: Partial<RulesConfig> = {},
	turn: Seat = "A",
): GameState => {
	const state = {
		...initialState(customRules(options), turn),
		board: new Map(
			(["A", "B"] as const).flatMap((seat) =>
				(stones[seat] ?? []).map(
					(p) => [p.replace("*", "") as PointId, { seat, king: p.endsWith("*") }] as const,
				),
			),
		),
	}
	return { ...state, positions: new Map([[positionKey(state), 1]]) }
}

/** A steps away from a capture it could make, so B may claim DAM (3 stones, or all of A's when it has 3). */
const missed = (aStones: string[]) => {
	const start = position({ A: aStones, B: ["2,4", "0,6"] })
	const played = applyTurn(start, { seat: "A", path: points("2,3", "1,3") })
	if (!played.ok) throw new Error(played.error.reason)
	return played.value.state
}

/** Both seats connected, so the match is playing at seq 0. `game` replaces the start position. */
const playing = async (game?: GameState) => {
	const h = roomHarness()
	const room = await h.build()
	await room.init()
	const a = await room.connect(alice)
	const b = await room.connect(budi)
	if (game) h.sqlite.query("UPDATE state SET game = ?").run(Schema.encodeSync(GameJson)(game))
	const stored = () => ({
		status: h.sqlite.query("SELECT status FROM meta").get(),
		state: h.sqlite.query("SELECT * FROM state").get(),
		moves: h.sqlite.query("SELECT * FROM moves").all(),
		outbox: h.sqlite.query("SELECT * FROM outbox").all(),
	})
	const game_ = () =>
		Schema.decodeUnknownSync(GameJson)(
			(h.sqlite.query("SELECT game FROM state").get() as { game: string }).game,
		)
	const seq = () => (h.sqlite.query("SELECT seq FROM state").get() as { seq: number }).seq
	const sockets = { A: a, B: b }
	/** What each seat has received, so a test can tell what came after an action. */
	const mark = () => ({ A: a.ws.sent.length, B: b.ws.sent.length })
	const since = (from: { A: number; B: number }, seat: Seat) =>
		messages({ ws: { ...sockets[seat].ws, sent: sockets[seat].ws.sent.slice(from[seat]) } })
	return { h, room, a, b, sockets, stored, game: game_, seq, mark, since }
}

const rejection = (socket: FakeSocket) => {
	const last = messages(socket).at(-1)
	return last?._tag === "game:rejected" ? last : undefined
}

describe("a full match through the handlers", () => {
	// Captures come first in `legalTurns`, so "first" never misses one and never gives a DAM claim.
	// "last" takes a plain step whenever it can, so it misses captures and the other seat claims DAM.
	const policies = [
		{ name: "first", pick: (turns: ReadonlyArray<Turn>) => turns[0]!, claims: false },
		{ name: "last", pick: (turns: ReadonlyArray<Turn>) => turns.at(-1)!, claims: true },
	]
	for (const { name, pick, claims } of policies)
		test(`plays the ${name} legal turn, and a DAM claim whenever one is pending, until the engine ends it`, async () => {
			const t = await playing()
			let actions = 0
			for (; t.stored().status && (t.stored().status as { status: string }).status === "playing";) {
				if (++actions > 5000) throw new Error("the match did not end")
				const game = t.game()
				const seq = t.seq()
				const seat = game.turn
				const dam = game.pendingDam
				if (dam && dam.against !== seat) {
					const taken = [...game.board]
						.filter(([, stone]) => stone.seat === dam.against)
						.slice(0, dam.count)
						.map(([id]) => id)
					await t.room.send(t.sockets[seat], { _tag: "game:claim_dam", seq, points: taken })
				} else {
					const turn = pick(legalTurns(game))
					await t.room.send(t.sockets[seat], { _tag: "game:turn", seq, path: turn.path })
				}
			}

			const final = t.game()
			const verdict = outcome(final)
			expect(verdict.kind).not.toBe("ongoing")
			expect(t.stored().status).toEqual({ status: "ended" })

			// Both seats got the same game messages, and none was rejected.
			const log = (socket: FakeSocket) => messages(socket).filter((m) => m._tag.startsWith("game:"))
			expect(log(t.a)).toEqual(log(t.b))
			expect(log(t.a).some((m) => m._tag === "game:rejected")).toBe(false)
			expect(log(t.a).length).toBeGreaterThan(10)
			const dams = (socket: FakeSocket) =>
				messages(socket).filter((m) => m._tag === "game:dam_claimed")
			if (claims) {
				expect(dams(t.a).length).toBeGreaterThan(0)
				expect(dams(t.b)).toEqual(dams(t.a))
			} else expect(dams(t.a)).toHaveLength(0)

			// room:ended reached both seats once, last, with the engine's verdict.
			for (const socket of [t.a, t.b]) {
				const ended = messages(socket).filter((m) => m._tag === "room:ended")
				expect(ended).toHaveLength(1)
				expect(messages(socket).at(-1)).toEqual(ended[0]!)
			}
			const ended = messages(t.a).at(-1)!
			if (ended._tag !== "room:ended") throw new Error("not ended")
			expect(ended.seq).toBe(t.seq())
			expect(ended.summary).toMatchObject({
				turns: final.ply,
				result: verdict,
				firstSeat: "A",
				seats,
			})
			// Every move is stored, and the state holds no clock or offer.
			expect(t.stored().moves).toHaveLength(log(t.a).length)
			expect(t.stored().state).toMatchObject({ turn_deadline: null, draw_offer: null })
			const [outbox] = t.stored().outbox as { summary: string; attempts: number }[]
			expect(Schema.decodeUnknownSync(SummaryJson)(outbox!.summary)).toEqual(ended.summary)

			// The match is over: another action is NotPlaying.
			await t.room.send(t.sockets[final.turn], { _tag: "game:resign", seq: t.seq() })
			expect(rejection(t.sockets[final.turn])?.error).toMatchObject({
				_tag: "NotPlaying",
				status: "ended",
			})
		})
})

describe("game:turn", () => {
	test("saves the state and the move, and tells both seats", async () => {
		const t = await playing()
		const turn = legalTurns(t.game())[0]!
		t.h.clock.advance(7_000)
		const before = t.mark()
		await t.room.send(t.a, { _tag: "game:turn", seq: 0, path: turn.path })

		const played = {
			_tag: "game:turn_played",
			seq: 1,
			seat: "A",
			path: turn.path,
			captured: [],
			promoted: false,
			pendingDam: null,
			turnDeadline: t.h.clock.now + 30_000,
		}
		expect(t.since(before, "A")).toEqual([played as never])
		expect(t.since(before, "B")).toEqual([played as never])
		expect(t.game().turn).toBe("B")
		expect(t.stored().state).toMatchObject({ seq: 1, turn_deadline: t.h.clock.now + 30_000 })
		expect(t.stored().moves).toEqual([
			{
				seq: 1,
				seat: "A",
				kind: "turn",
				points: JSON.stringify(turn.path),
				captured: "[]",
				at: t.h.clock.now,
			},
		])
	})

	test("the turn_played of a miss carries pendingDam", async () => {
		const t = await playing(position({ A: ["0,0", "2,0", "4,0", "2,3"], B: ["2,4", "0,6"] }))
		const before = t.mark()
		await t.room.send(t.a, { _tag: "game:turn", seq: 0, path: points("2,3", "1,3") })
		expect(t.since(before, "B")[0]).toMatchObject({
			_tag: "game:turn_played",
			pendingDam: { against: "A", count: 3 },
		})
	})

	test("the other seat cannot play on the player's turn, and the player cannot play twice", async () => {
		const t = await playing()
		const turn = legalTurns(t.game())[0]!
		await t.room.send(t.a, { _tag: "game:turn", seq: 0, path: turn.path })
		const reply = legalTurns(t.game())[0]!
		const before = t.mark()
		const stored = t.stored()
		await t.room.send(t.a, { _tag: "game:turn", seq: 1, path: reply.path })
		expect(rejection(t.a)?.error).toMatchObject({ _tag: "IllegalTurn", reason: "not_your_turn" })
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})
})

describe("StaleSeq", () => {
	test("an old seq gets StaleSeq, changes nothing, and tells nobody else", async () => {
		const t = await playing()
		const first = legalTurns(t.game())[0]!
		await t.room.send(t.a, { _tag: "game:turn", seq: 0, path: first.path })
		const second = legalTurns(t.game())[0]!
		await t.room.send(t.b, { _tag: "game:turn", seq: 1, path: second.path })
		expect(t.seq()).toBe(2)

		const stored = t.stored()
		const before = t.mark()
		const stale = legalTurns(t.game())[0]!
		// A double tap of the first message, and a message from before the last update.
		await t.room.send(t.a, { _tag: "game:turn", seq: 0, path: stale.path })
		await t.room.send(t.a, { _tag: "game:turn", seq: 1, path: stale.path })
		await t.room.send(t.a, { _tag: "game:turn", seq: 3, path: stale.path })

		const replies = t.since(before, "A")
		expect(replies).toHaveLength(3)
		for (const [i, got] of [0, 1, 3].entries())
			expect(replies[i]).toMatchObject({
				_tag: "game:rejected",
				seq: 2,
				error: { _tag: "StaleSeq", expected: 2, got },
			})
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})

	test("every game action checks the seq", async () => {
		const t = await playing()
		const stored = t.stored()
		const before = t.mark()
		for (const msg of [
			{ _tag: "game:claim_dam", seq: 9, points: [] },
			{ _tag: "game:resign", seq: 9 },
			{ _tag: "game:offer_draw", seq: 9 },
			{ _tag: "game:answer_draw", seq: 9, accept: true },
		])
			await t.room.send(t.a, msg)
		expect(
			t.since(before, "A").map((m) => (m._tag === "game:rejected" ? m.error._tag : m._tag)),
		).toEqual(["StaleSeq", "StaleSeq", "StaleSeq", "StaleSeq"])
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})
})

describe("NotPlaying", () => {
	test("a match that has not started rejects an action", async () => {
		const h = roomHarness()
		const room = await h.build()
		await room.init()
		const a = await room.connect(alice)
		await room.send(a, { _tag: "game:resign", seq: 0 })
		expect(rejection(a)).toMatchObject({ seq: 0, error: { _tag: "NotPlaying", status: "waiting" } })
	})
})

describe("IllegalTurn", () => {
	const cases: ReadonlyArray<{
		reason: string
		game?: GameState
		seat: Seat
		path: string[]
	}> = [
		{ reason: "not_your_turn", seat: "B", path: ["2,5", "2,4"] },
		{ reason: "not_your_stone", seat: "A", path: ["2,4", "2,5"] },
		{ reason: "bad_path", seat: "A", path: ["2,3"] },
		{
			reason: "must_capture",
			game: position({ A: ["2,3"], B: ["2,4"] }, { mustCapture: true }),
			seat: "A",
			path: ["2,3", "1,3"],
		},
		{
			reason: "must_continue_jump",
			game: position({ A: ["2,3"], B: ["2,4", "2,6"] }),
			seat: "A",
			path: ["2,3", "2,5"],
		},
		{
			reason: "backward_step",
			game: position({ A: ["2,4"], B: ["0,6"] }),
			seat: "A",
			path: ["2,4", "2,3"],
		},
		{
			reason: "king_step_count",
			game: position({ A: ["2,0*"], B: ["0,4"] }),
			seat: "A",
			path: ["2,0", "2,2"],
		},
	]

	for (const { reason, game, seat, path } of cases)
		test(`${reason} reaches the sender as game:rejected and nobody else`, async () => {
			const t = await playing(game)
			const other = seat === "A" ? "B" : "A"
			const stored = t.stored()
			const before = t.mark()
			await t.room.send(t.sockets[seat], { _tag: "game:turn", seq: 0, path })
			expect(t.since(before, seat)).toMatchObject([
				{ _tag: "game:rejected", seq: 0, error: { _tag: "IllegalTurn", reason } },
			])
			expect(t.since(before, other)).toEqual([])
			expect(t.stored()).toEqual(stored)
		})

	test("the cases cover every reason the protocol has", () => {
		expect(cases.map((c) => c.reason).sort()).toEqual(
			[
				"backward_step",
				"bad_path",
				"king_step_count",
				"must_capture",
				"must_continue_jump",
				"not_your_stone",
				"not_your_turn",
			].sort(),
		)
	})
})

describe("game:claim_dam", () => {
	const aStones = ["0,0", "2,0", "4,0", "2,3"]

	test("removes the stones, bumps seq, keeps the deadline, and tells both seats", async () => {
		const t = await playing(missed(aStones))
		const deadline = (t.stored().state as { turn_deadline: number | null }).turn_deadline
		t.h.clock.advance(4_000)
		const before = t.mark()
		await t.room.send(t.b, {
			_tag: "game:claim_dam",
			seq: 0,
			points: points("0,0", "2,0", "4,0"),
		})

		const claimed = {
			_tag: "game:dam_claimed",
			seq: 1,
			seat: "B",
			points: points("0,0", "2,0", "4,0"),
		}
		expect(t.since(before, "A")).toEqual([claimed as never])
		expect(t.since(before, "B")).toEqual([claimed as never])
		expect(t.game().pendingDam).toBeNull()
		expect([...t.game().board.keys()].map(String).sort()).toEqual(["0,6", "1,3", "2,4"])
		expect(t.stored().state).toMatchObject({ seq: 1, turn_deadline: deadline })
		expect(t.stored().moves).toEqual([
			{
				seq: 1,
				seat: "B",
				kind: "dam",
				points: JSON.stringify(points("0,0", "2,0", "4,0")),
				captured: JSON.stringify(points("0,0", "2,0", "4,0")),
				at: t.h.clock.now,
			},
		])
	})

	test("a claim that takes the last stones ends the match", async () => {
		const t = await playing(missed(["2,0", "4,0", "2,3"]))
		const before = t.mark()
		await t.room.send(t.b, { _tag: "game:claim_dam", seq: 0, points: points("2,0", "4,0", "1,3") })
		for (const seat of ["A", "B"] as const) {
			const got = t.since(before, seat)
			expect(got.map((m) => m._tag)).toEqual(["game:dam_claimed", "room:ended"])
			expect(got[1]).toMatchObject({
				seq: 2,
				summary: { result: { kind: "win", winner: "B", reason: "no_stones" } },
			})
		}
		expect(t.stored().status).toEqual({ status: "ended" })
	})

	const bad: ReadonlyArray<{ reason: string; game?: GameState; seat: Seat; points: string[] }> = [
		{ reason: "no_pending_dam", seat: "A", points: ["2,5"] },
		{ reason: "wrong_count", game: missed(aStones), seat: "B", points: ["0,0", "2,0"] },
		{
			reason: "not_opponent_stone",
			game: missed(aStones),
			seat: "B",
			points: ["0,0", "2,0", "2,4"],
		},
	]

	for (const { reason, game, seat, points: claim } of bad)
		test(`${reason} reaches the sender as game:rejected and nobody else`, async () => {
			const t = await playing(game)
			const other = seat === "A" ? "B" : "A"
			const stored = t.stored()
			const before = t.mark()
			await t.room.send(t.sockets[seat], { _tag: "game:claim_dam", seq: 0, points: claim })
			expect(t.since(before, seat)).toMatchObject([
				{ _tag: "game:rejected", seq: 0, error: { _tag: "IllegalDam", reason } },
			])
			expect(t.since(before, other)).toEqual([])
			expect(t.stored()).toEqual(stored)
		})
})

describe("game:resign", () => {
	test("ends the match with the other seat as the winner", async () => {
		const t = await playing()
		await t.room.send(t.a, { _tag: "game:turn", seq: 0, path: legalTurns(t.game())[0]!.path })
		t.h.clock.advance(9_000)
		const before = t.mark()
		await t.room.send(t.a, { _tag: "game:resign", seq: 1 })

		for (const seat of ["A", "B"] as const)
			expect(t.since(before, seat)).toEqual([
				{
					_tag: "room:ended",
					seq: 2,
					summary: {
						roomId: expect.anything(),
						setup,
						seats,
						firstSeat: "A",
						result: { kind: "win", winner: "B", reason: "resign" },
						turns: 1,
						startedAt: expect.any(Number),
						endedAt: t.h.clock.now,
					},
				},
			] as never)
		expect(t.stored().status).toEqual({ status: "ended" })
		expect(t.stored().state).toMatchObject({ seq: 2, turn_deadline: null, draw_offer: null })
		expect(t.stored().outbox).toHaveLength(1)
	})

	test("after the end every action is NotPlaying with the current seq", async () => {
		const t = await playing()
		await t.room.send(t.b, { _tag: "game:resign", seq: 0 })
		const stored = t.stored()
		const before = t.mark()
		await t.room.send(t.a, { _tag: "game:turn", seq: 1, path: points("2,3", "2,4") })
		await t.room.send(t.a, { _tag: "game:offer_draw", seq: 1 })
		expect(t.since(before, "A")).toMatchObject([
			{ _tag: "game:rejected", seq: 1, error: { _tag: "NotPlaying", status: "ended" } },
			{ _tag: "game:rejected", seq: 1, error: { _tag: "NotPlaying", status: "ended" } },
		])
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})
})

describe("draw offers", () => {
	test("an offer bumps seq, is saved, and tells both seats", async () => {
		const t = await playing()
		const before = t.mark()
		await t.room.send(t.a, { _tag: "game:offer_draw", seq: 0 })
		for (const seat of ["A", "B"] as const)
			expect(t.since(before, seat)).toEqual([{ _tag: "game:draw_offered", seq: 1, by: "A" }])
		expect(t.stored().state).toMatchObject({ seq: 1, draw_offer: "A" })
	})

	test("an offer while one is pending, and an answer with nothing to answer, change nothing and get no reply", async () => {
		const t = await playing()
		await t.room.send(t.b, { _tag: "game:answer_draw", seq: 0, accept: true })
		expect(t.seq()).toBe(0)
		await t.room.send(t.a, { _tag: "game:offer_draw", seq: 0 })

		const stored = t.stored()
		const before = t.mark()
		await t.room.send(t.b, { _tag: "game:offer_draw", seq: 1 })
		await t.room.send(t.a, { _tag: "game:offer_draw", seq: 1 })
		// The offerer cannot answer their own offer.
		await t.room.send(t.a, { _tag: "game:answer_draw", seq: 1, accept: true })
		expect(t.since(before, "A")).toEqual([])
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})

	test("accepting ends the match as a draw by agreement", async () => {
		const t = await playing()
		await t.room.send(t.a, { _tag: "game:offer_draw", seq: 0 })
		const before = t.mark()
		await t.room.send(t.b, { _tag: "game:answer_draw", seq: 1, accept: true })
		for (const seat of ["A", "B"] as const)
			expect(t.since(before, seat)).toMatchObject([
				{ _tag: "room:ended", seq: 2, summary: { result: { kind: "draw", reason: "agreed" } } },
			])
		expect(t.stored().status).toEqual({ status: "ended" })
		expect(t.stored().state).toMatchObject({ seq: 2, draw_offer: null, turn_deadline: null })
	})

	test("declining clears the offer and sends a fresh snapshot to both seats", async () => {
		const t = await playing()
		await t.room.send(t.a, { _tag: "game:offer_draw", seq: 0 })
		const before = t.mark()
		await t.room.send(t.b, { _tag: "game:answer_draw", seq: 1, accept: false })
		for (const seat of ["A", "B"] as const) {
			const got = t.since(before, seat)
			expect(got).toHaveLength(1)
			expect(got[0]).toMatchObject({
				_tag: "room:snapshot",
				view: { seq: 2, drawOffer: null, status: "playing", you: seat },
			})
		}
		expect(t.stored().state).toMatchObject({ seq: 2, draw_offer: null })
		expect(t.stored().status).toEqual({ status: "playing" })
		// The match goes on, and a new offer is possible.
		await t.room.send(t.b, { _tag: "game:offer_draw", seq: 2 })
		expect(t.stored().state).toMatchObject({ seq: 3, draw_offer: "B" })
	})

	test("a turn by the seat that received the offer drops it, the offerer's turn does not", async () => {
		const t = await playing()
		await t.room.send(t.b, { _tag: "game:offer_draw", seq: 0 })
		await t.room.send(t.a, { _tag: "game:turn", seq: 1, path: legalTurns(t.game())[0]!.path })
		expect(t.stored().state).toMatchObject({ seq: 2, draw_offer: null })

		await t.room.send(t.b, { _tag: "game:offer_draw", seq: 2 })
		await t.room.send(t.b, { _tag: "game:turn", seq: 3, path: legalTurns(t.game())[0]!.path })
		expect(t.stored().state).toMatchObject({ seq: 4, draw_offer: "B" })
		await t.room.send(t.a, { _tag: "game:turn", seq: 4, path: legalTurns(t.game())[0]!.path })
		expect(t.stored().state).toMatchObject({ seq: 5, draw_offer: null })
	})
})
