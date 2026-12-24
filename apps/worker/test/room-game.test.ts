import { describe, expect, test } from "bun:test"
import {
	applyTurn,
	customRules,
	initialState,
	legalTurns,
	outcome,
	positionKey,
} from "@damdaman/engine"
import type { GameState, PointId, RulesConfig, Seat, Turn } from "@damdaman/engine"
import {
	ClientMsg,
	GameState as GameStateSchema,
	IllegalDam,
	IllegalTurn,
	NotPlaying,
	ServerMsg,
	StaleSeq,
	OPENING_MS,
} from "@damdaman/protocol"
import { Schema } from "effect"
import { REMATCH_SECONDS } from "../src/domain/room.ts"
import { alice, budi, messages, roomHarness, seats, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"

const GameJson = Schema.fromJsonString(GameStateSchema)

const client = ClientMsg.cases
const server = ServerMsg.cases

const points = (...p: Array<string>) => p as Array<PointId>

/** A hand-built position: the stones of each seat, `turn` to move. A point written with a trailing `*` holds a king. */
const position = (
	stones: { A?: Array<string>; B?: Array<string> },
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
const missed = (aStones: Array<string>) => {
	const start = position({ A: aStones, B: ["2,4", "0,6"] })
	const played = applyTurn(start, { seat: "A", path: points("2,3", "1,3") })
	if (!played.ok) {
		throw new Error(played.error.reason)
	}
	return played.value.state
}

/** Both seats connected, so the match is playing at seq 0. `game` replaces the start position. */
const playing = async (game?: GameState, options: Parameters<typeof roomHarness>[0] = {}) => {
	const h = roomHarness(options)
	const room = await h.build()
	await room.init()
	const a = await room.connect(alice)
	const b = await room.connect(budi)
	await h.clock.advance(OPENING_MS)
	if (game) {
		h.sqlite.query("UPDATE state SET game = ?").run(Schema.encodeSync(GameJson)(game))
	}
	const stored = () => ({
		status: h.sqlite.query("SELECT status FROM meta").get(),
		state: h.sqlite.query("SELECT * FROM state").get(),
		moves: h.sqlite.query("SELECT * FROM moves").all(),
		outbox: h.sqlite.query("SELECT * FROM outbox").all(),
		matches: h.d1.sqlite.query("SELECT room_id, turns, ended_at FROM matches").all(),
		players: h.d1.sqlite.query("SELECT seat FROM match_players ORDER BY seat").all(),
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
	return last && ServerMsg.guards["game:rejected"](last) ? last : undefined
}

describe("a full match through the handlers", () => {
	// Captures come first in `legalTurns`, so "first" never misses one and never gives a DAM claim.
	// "last" takes a plain step whenever it can, so it misses captures and the other seat claims DAM.
	const policies = [
		{ name: "first", pick: (turns: ReadonlyArray<Turn>) => turns[0]!, claims: false },
		{ name: "last", pick: (turns: ReadonlyArray<Turn>) => turns.at(-1)!, claims: true },
	]
	for (const { name, pick, claims } of policies) {
		test(`plays the ${name} legal turn, and a DAM claim whenever one is pending, until the engine ends it`, async () => {
			const t = await playing()
			let actions = 0
			for (; t.stored().status && (t.stored().status as { status: string }).status === "playing";) {
				if (++actions > 5000) {
					throw new Error("the match did not end")
				}
				const game = t.game()
				const seq = t.seq()
				const seat = game.turn
				const dam = game.pendingDam
				if (dam && dam.against !== seat) {
					const taken = [...game.board]
						.filter(([, stone]) => stone.seat === dam.against)
						.slice(0, dam.count)
						.map(([id]) => id)
					await t.room.send(t.sockets[seat], client["game:claim_dam"].make({ seq, points: taken }))
				} else {
					const turn = pick(legalTurns(game))
					await t.room.send(t.sockets[seat], client["game:turn"].make({ seq, path: turn.path }))
				}
			}

			const final = t.game()
			const verdict = outcome(final)
			expect(verdict.kind).not.toBe("ongoing")
			expect(t.stored().status).toEqual({ status: "ended" })

			// Both seats got the same game messages, and none was rejected.
			const log = (socket: FakeSocket) => messages(socket).filter((m) => m._tag.startsWith("game:"))
			expect(log(t.a)).toEqual(log(t.b))
			expect(log(t.a).some(ServerMsg.guards["game:rejected"])).toBe(false)
			expect(log(t.a).length).toBeGreaterThan(10)
			const dams = (socket: FakeSocket) =>
				messages(socket).filter(ServerMsg.guards["game:dam_claimed"])
			if (claims) {
				expect(dams(t.a).length).toBeGreaterThan(0)
				expect(dams(t.b)).toEqual(dams(t.a))
			} else {
				expect(dams(t.a)).toHaveLength(0)
			}

			// room:ended reached both seats once, then the rematch window, last, with the engine's verdict.
			for (const socket of [t.a, t.b]) {
				const ended = messages(socket).filter(ServerMsg.guards["room:ended"])
				expect(ended).toHaveLength(1)
				expect(messages(socket).at(-2)).toEqual(ended[0])
				expect(messages(socket).at(-1)?._tag).toBe("room:rematch_state")
			}

			const ended = messages(t.a).at(-2)!
			if (!ServerMsg.guards["room:ended"](ended)) {
				throw new Error("not ended")
			}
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
			// The summary went to D1 at once, so the outbox is empty.
			expect(t.stored().outbox).toEqual([])
			expect(t.stored().matches).toEqual([
				{
					room_id: ended.summary.roomId,
					turns: ended.summary.turns,
					ended_at: ended.summary.endedAt,
				},
			])
			expect(t.stored().players).toEqual([{ seat: "A" }, { seat: "B" }])

			// The match is over: another action is NotPlaying.
			await t.room.send(t.sockets[final.turn], client["game:resign"].make({ seq: t.seq() }))
			expect(rejection(t.sockets[final.turn])?.error).toEqual(new NotPlaying({ status: "ended" }))

			// A snapshot after the match carries the counts the broadcast messages add up to.
			const count = (seat: Seat, kind: "kings" | "dams") =>
				kind === "kings"
					? messages(t.a)
							.filter(ServerMsg.guards["game:turn_played"])
							.filter((m) => m.seat === seat && m.promoted).length
					: dams(t.a).filter((m) => m.seat === seat).length
			await t.room.send(t.a, client["room:sync"].make({}))
			const snapshot = messages(t.a).filter(ServerMsg.guards["room:snapshot"]).at(-1)!
			expect(snapshot.view.stats).toEqual({
				kings: { A: count("A", "kings"), B: count("B", "kings") },
				dams: { A: count("A", "dams"), B: count("B", "dams") },
			})
		})
	}
})

describe("game:turn", () => {
	test("saves the state and the move, and tells both seats", async () => {
		const t = await playing()
		const turn = legalTurns(t.game())[0]!
		await t.h.clock.advance(7000)
		const before = t.mark()
		await t.room.send(t.a, client["game:turn"].make({ seq: 0, path: turn.path }))

		const played = server["game:turn_played"].make({
			seq: 1,
			seat: "A",
			path: turn.path,
			captured: [],
			promoted: false,
			pendingDam: null,
			turnDeadline: t.h.clock.now + 30_000,
			// A spent 7 of its 30 s, and the harness gives no increment.
			bank: 23_000,
		})
		expect(t.since(before, "A")).toEqual([played])
		expect(t.since(before, "B")).toEqual([played])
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
		await t.room.send(t.a, client["game:turn"].make({ seq: 0, path: points("2,3", "1,3") }))
		const [played] = t.since(before, "B")
		expect(played && ServerMsg.guards["game:turn_played"](played)).toBe(true)
		expect(played).toMatchObject({ pendingDam: { against: "A", count: 3 } })
	})

	test("the other seat cannot play on the player's turn, and the player cannot play twice", async () => {
		const t = await playing()
		const turn = legalTurns(t.game())[0]!
		await t.room.send(t.a, client["game:turn"].make({ seq: 0, path: turn.path }))
		const reply = legalTurns(t.game())[0]!
		const before = t.mark()
		const stored = t.stored()
		await t.room.send(t.a, client["game:turn"].make({ seq: 1, path: reply.path }))
		expect(rejection(t.a)?.error).toEqual(new IllegalTurn({ reason: "not_your_turn" }))
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})
})

describe("StaleSeq", () => {
	test("an old seq gets StaleSeq, changes nothing, and tells nobody else", async () => {
		const t = await playing()
		const first = legalTurns(t.game())[0]!
		await t.room.send(t.a, client["game:turn"].make({ seq: 0, path: first.path }))
		const second = legalTurns(t.game())[0]!
		await t.room.send(t.b, client["game:turn"].make({ seq: 1, path: second.path }))
		expect(t.seq()).toBe(2)

		const stored = t.stored()
		const before = t.mark()
		const stale = legalTurns(t.game())[0]!
		// A double tap of the first message, and a message from before the last update.
		await t.room.send(t.a, client["game:turn"].make({ seq: 0, path: stale.path }))
		await t.room.send(t.a, client["game:turn"].make({ seq: 1, path: stale.path }))
		await t.room.send(t.a, client["game:turn"].make({ seq: 3, path: stale.path }))

		const replies = t.since(before, "A")
		expect(replies).toHaveLength(3)
		for (const [i, got] of [0, 1, 3].entries()) {
			expect(replies[i]).toEqual(
				server["game:rejected"].make({ seq: 2, error: new StaleSeq({ expected: 2, got }) }),
			)
		}
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})

	test("every game action checks the seq", async () => {
		const t = await playing()
		const stored = t.stored()
		const before = t.mark()
		const stale = [
			client["game:claim_dam"].make({ seq: 9, points: [] }),
			client["game:resign"].make({ seq: 9 }),
			client["game:offer_draw"].make({ seq: 9 }),
			client["game:answer_draw"].make({ seq: 9, accept: true }),
		]
		for (const msg of stale) {
			await t.room.send(t.a, msg)
		}
		expect(
			t
				.since(before, "A")
				.map((m) => (ServerMsg.guards["game:rejected"](m) ? m.error._tag : m._tag)),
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
		await room.send(a, client["game:resign"].make({ seq: 0 }))
		expect(rejection(a)).toEqual(
			server["game:rejected"].make({ seq: 0, error: new NotPlaying({ status: "waiting" }) }),
		)
	})
})

describe("IllegalTurn", () => {
	const cases: ReadonlyArray<{
		reason: IllegalTurn["reason"]
		game?: GameState
		seat: Seat
		path: Array<string>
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

	for (const { reason, game, seat, path } of cases) {
		test(`${reason} reaches the sender as game:rejected and nobody else`, async () => {
			const t = await playing(game)
			const other = seat === "A" ? "B" : "A"
			const stored = t.stored()
			const before = t.mark()
			await t.room.send(
				t.sockets[seat],
				client["game:turn"].make({ seq: 0, path: points(...path) }),
			)
			expect(t.since(before, seat)).toEqual([
				server["game:rejected"].make({ seq: 0, error: new IllegalTurn({ reason }) }),
			])
			expect(t.since(before, other)).toEqual([])
			expect(t.stored()).toEqual(stored)
		})
	}

	test("the cases cover every reason the protocol has", () => {
		expect<Array<string>>(cases.map((c) => c.reason).sort()).toEqual(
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

	test("earns no increment: the move after it earns the only one", async () => {
		const t = await playing(missed(aStones), { incrementSeconds: 5 })
		const deadline = (t.stored().state as { turn_deadline: number }).turn_deadline
		await t.h.clock.advance(4000)
		await t.room.send(
			t.b,
			client["game:claim_dam"].make({ seq: 0, points: points("0,0", "2,0", "4,0") }),
		)
		expect(t.h.sqlite.query("SELECT * FROM clock").all()).toEqual([])
		await t.h.clock.advance(2000)
		const turn = legalTurns(t.game())[0]!
		await t.room.send(t.b, client["game:turn"].make({ seq: 1, path: turn.path }))
		const turns = messages(t.b).filter(ServerMsg.guards["game:turn_played"])
		expect(turns.at(-1)!.bank).toBe(deadline - t.h.clock.now + 5000)
	})

	test("removes the stones, bumps seq, keeps the deadline, and tells both seats", async () => {
		const t = await playing(missed(aStones))
		const deadline = (t.stored().state as { turn_deadline: number | null }).turn_deadline
		await t.h.clock.advance(4000)
		const before = t.mark()
		await t.room.send(
			t.b,
			client["game:claim_dam"].make({ seq: 0, points: points("0,0", "2,0", "4,0") }),
		)

		const claimed = server["game:dam_claimed"].make({
			seq: 1,
			seat: "B",
			points: points("0,0", "2,0", "4,0"),
		})
		expect(t.since(before, "A")).toEqual([claimed])
		expect(t.since(before, "B")).toEqual([claimed])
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
		await t.room.send(
			t.b,
			client["game:claim_dam"].make({ seq: 0, points: points("2,0", "4,0", "1,3") }),
		)
		for (const seat of ["A", "B"] as const) {
			const got = t.since(before, seat)
			expect(got.map((m) => m._tag)).toEqual([
				"game:dam_claimed",
				"room:ended",
				"room:rematch_state",
			])
			expect(got[1]).toMatchObject({
				seq: 2,
				summary: { result: { kind: "win", winner: "B", reason: "no_stones" } },
			})
		}
		expect(t.stored().status).toEqual({ status: "ended" })
	})

	const bad: ReadonlyArray<{
		reason: IllegalDam["reason"]
		game?: GameState
		seat: Seat
		points: Array<string>
	}> = [
		{ reason: "no_pending_dam", seat: "A", points: ["2,5"] },
		{ reason: "wrong_count", game: missed(aStones), seat: "B", points: ["0,0", "2,0"] },
		{
			reason: "not_opponent_stone",
			game: missed(aStones),
			seat: "B",
			points: ["0,0", "2,0", "2,4"],
		},
	]

	for (const { reason, game, seat, points: claim } of bad) {
		test(`${reason} reaches the sender as game:rejected and nobody else`, async () => {
			const t = await playing(game)
			const other = seat === "A" ? "B" : "A"
			const stored = t.stored()
			const before = t.mark()
			await t.room.send(
				t.sockets[seat],
				client["game:claim_dam"].make({ seq: 0, points: points(...claim) }),
			)
			expect(t.since(before, seat)).toEqual([
				server["game:rejected"].make({ seq: 0, error: new IllegalDam({ reason }) }),
			])
			expect(t.since(before, other)).toEqual([])
			expect(t.stored()).toEqual(stored)
		})
	}
})

describe("game:resign", () => {
	test("ends the match with the other seat as the winner", async () => {
		const t = await playing()
		await t.room.send(
			t.a,
			client["game:turn"].make({ seq: 0, path: legalTurns(t.game())[0]!.path }),
		)
		await t.h.clock.advance(9000)
		const before = t.mark()
		await t.room.send(t.a, client["game:resign"].make({ seq: 1 }))

		for (const seat of ["A", "B"] as const) {
			const got = t.since(before, seat)
			// The rematch window follows the verdict with the same seq, so Rematch is on without a reconnect.
			expect(got.map((m) => m._tag)).toEqual(["room:ended", "room:rematch_state"])
			const [ended, window] = got
			if (!ended || !ServerMsg.guards["room:ended"](ended)) {
				throw new Error("not ended")
			}
			expect(window).toEqual(
				server["room:rematch_state"].make({
					seq: ended.seq,
					ready: [],
					deadline: t.h.clock.now + REMATCH_SECONDS * 1000,
				}),
			)
			expect(ended.seq).toBe(2)
			expect(ended.summary).toEqual({
				roomId: expect.anything(),
				setup,
				seats,
				firstSeat: "A",
				result: { kind: "win", winner: "B", reason: "resign" },
				turns: 1,
				startedAt: expect.any(Number),
				endedAt: t.h.clock.now,
			})
		}
		expect(t.stored().status).toEqual({ status: "ended" })
		expect(t.stored().state).toMatchObject({ seq: 2, turn_deadline: null, draw_offer: null })
		expect(t.stored().outbox).toEqual([])
		expect(t.stored().matches).toHaveLength(1)
	})

	test("after the end every action is NotPlaying with the current seq", async () => {
		const t = await playing()
		await t.room.send(t.b, client["game:resign"].make({ seq: 0 }))
		const stored = t.stored()
		const before = t.mark()
		await t.room.send(t.a, client["game:turn"].make({ seq: 1, path: points("2,3", "2,4") }))
		await t.room.send(t.a, client["game:offer_draw"].make({ seq: 1 }))
		const over = server["game:rejected"].make({
			seq: 1,
			error: new NotPlaying({ status: "ended" }),
		})
		expect(t.since(before, "A")).toEqual([over, over])
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})
})

describe("draw offers", () => {
	test("an offer bumps seq, is saved, and tells both seats", async () => {
		const t = await playing()
		const before = t.mark()
		await t.room.send(t.a, client["game:offer_draw"].make({ seq: 0 }))
		for (const seat of ["A", "B"] as const) {
			expect(t.since(before, seat)).toEqual([server["game:draw_offered"].make({ seq: 1, by: "A" })])
		}
		expect(t.stored().state).toMatchObject({ seq: 1, draw_offer: "A" })
	})

	test("an offer while one is pending, and an answer with nothing to answer, change nothing and get no reply", async () => {
		const t = await playing()
		await t.room.send(t.b, client["game:answer_draw"].make({ seq: 0, accept: true }))
		expect(t.seq()).toBe(0)
		await t.room.send(t.a, client["game:offer_draw"].make({ seq: 0 }))

		const stored = t.stored()
		const before = t.mark()
		await t.room.send(t.b, client["game:offer_draw"].make({ seq: 1 }))
		await t.room.send(t.a, client["game:offer_draw"].make({ seq: 1 }))
		// The offerer cannot answer their own offer.
		await t.room.send(t.a, client["game:answer_draw"].make({ seq: 1, accept: true }))
		expect(t.since(before, "A")).toEqual([])
		expect(t.since(before, "B")).toEqual([])
		expect(t.stored()).toEqual(stored)
	})

	test("accepting ends the match as a draw by agreement", async () => {
		const t = await playing()
		await t.room.send(t.a, client["game:offer_draw"].make({ seq: 0 }))
		const before = t.mark()
		await t.room.send(t.b, client["game:answer_draw"].make({ seq: 1, accept: true }))
		for (const seat of ["A", "B"] as const) {
			const got = t.since(before, seat)
			expect(got.map((m) => m._tag)).toEqual(["room:ended", "room:rematch_state"])
			expect(got[0]).toMatchObject({
				seq: 2,
				summary: { result: { kind: "draw", reason: "agreed" } },
			})
		}
		expect(t.stored().status).toEqual({ status: "ended" })
		expect(t.stored().state).toMatchObject({ seq: 2, draw_offer: null, turn_deadline: null })
	})

	test("declining clears the offer and sends a fresh snapshot to both seats", async () => {
		const t = await playing()
		await t.room.send(t.a, client["game:offer_draw"].make({ seq: 0 }))
		const before = t.mark()
		await t.room.send(t.b, client["game:answer_draw"].make({ seq: 1, accept: false }))
		for (const seat of ["A", "B"] as const) {
			const got = t.since(before, seat)
			expect(got).toHaveLength(1)
			expect(got.every(ServerMsg.guards["room:snapshot"])).toBe(true)
			expect(got[0]).toMatchObject({
				view: { seq: 2, drawOffer: null, status: "playing", you: seat },
			})
		}
		expect(t.stored().state).toMatchObject({ seq: 2, draw_offer: null })
		expect(t.stored().status).toEqual({ status: "playing" })
		// The match goes on, and a new offer is possible.
		await t.room.send(t.b, client["game:offer_draw"].make({ seq: 2 }))
		expect(t.stored().state).toMatchObject({ seq: 3, draw_offer: "B" })
	})

	test("a turn by the seat that received the offer drops it, the offerer's turn does not", async () => {
		const t = await playing()
		await t.room.send(t.b, client["game:offer_draw"].make({ seq: 0 }))
		await t.room.send(
			t.a,
			client["game:turn"].make({ seq: 1, path: legalTurns(t.game())[0]!.path }),
		)
		expect(t.stored().state).toMatchObject({ seq: 2, draw_offer: null })

		await t.room.send(t.b, client["game:offer_draw"].make({ seq: 2 }))
		await t.room.send(
			t.b,
			client["game:turn"].make({ seq: 3, path: legalTurns(t.game())[0]!.path }),
		)
		expect(t.stored().state).toMatchObject({ seq: 4, draw_offer: "B" })
		await t.room.send(
			t.a,
			client["game:turn"].make({ seq: 4, path: legalTurns(t.game())[0]!.path }),
		)
		expect(t.stored().state).toMatchObject({ seq: 5, draw_offer: null })
	})
})
