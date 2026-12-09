import { describe, expect, test } from "bun:test"
import {
	applyTurn,
	claimDam,
	customRules,
	initialState,
	legalTurns,
	outcome,
	positionKey,
} from "@damdaman/engine"
import type { GameState, PointId, Seat } from "@damdaman/engine"
import { Predicate } from "effect"
import { botSource, levelName } from "../src/match/bot-source"
import { chooseDam, chooseTurn, levels } from "../src/match/bot"
import type { Level } from "../src/match/bot"
import { defaultSetup, localSource } from "../src/match/local-source"
import type { MatchEvent, MatchSource, MatchView } from "../src/match/types"

const id = (s: string) => s as PointId

/** A hand-built position: the stones of each seat and the player to move. */
const position = (stones: { A: Array<string>; B: Array<string> }, turn: Seat): GameState => {
	const state = {
		...initialState(customRules(), turn),
		board: new Map(
			(["A", "B"] as const).flatMap((seat) =>
				stones[seat].map((p) => [id(p), { seat, king: false }] as const),
			),
		),
	}
	return { ...state, positions: new Map([[positionKey(state), 1]]) }
}

/** A small seeded random generator, so a failing match can be replayed. */
const rng = (seed: number) => () => {
	seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296
	return seed / 4_294_967_296
}

const settle = () => Bun.sleep(3)

describe("chooseTurn, easy", () => {
	test("takes a capture over a step", () => {
		const state = position({ A: ["2,3", "0,2"], B: ["2,4"] }, "A")
		expect(legalTurns(state).length).toBeGreaterThan(1)
		for (const value of [0, 0.5, 0.99]) {
			expect(chooseTurn("easy", state, () => value)?.path).toEqual([id("2,3"), id("2,5")])
		}
	})

	test("takes the longer multi-jump over the shorter one", () => {
		// 2,2 jumps twice down the middle column. 4,3 jumps once down the right column.
		const state = position({ A: ["2,2", "4,3"], B: ["2,3", "2,5", "4,4"] }, "A")
		for (const value of [0, 0.5, 0.99]) {
			expect(chooseTurn("easy", state, () => value)?.path).toEqual([
				id("2,2"),
				id("2,4"),
				id("2,6"),
			])
		}
	})

	test("is deterministic for a fixed random", () => {
		const state = initialState(defaultSetup.rules, "A")
		expect(chooseTurn("easy", state, rng(3))).toEqual(chooseTurn("easy", state, rng(3)))
		expect(legalTurns(state)).toContainEqual(chooseTurn("easy", state, rng(3))!)
	})
})

/** The turns a player could pick that leave the other seat with no capture. */
const safeTurns = (state: GameState) =>
	legalTurns(state).filter((turn) => {
		const result = applyTurn(state, turn)
		return (
			result.ok &&
			!legalTurns(result.value.state).some((reply) => {
				const next = applyTurn(result.value.state, reply)
				return next.ok && next.value.captured.length > 0
			})
		)
	})

const capturesOn = (state: GameState) =>
	legalTurns(state).some((turn) => {
		const result = applyTurn(state, turn)
		return result.ok && result.value.captured.length > 0
	})

/** Every position a seeded random game goes through, with the player to move having no capture. */
const quietPositions = (seed: number, plies: number) => {
	const random = rng(seed)
	let state = initialState(defaultSetup.rules, "A")
	const out: Array<GameState> = []
	for (let i = 0; i < plies; i++) {
		if (!capturesOn(state)) {
			out.push(state)
		}
		const turn = chooseTurn("easy", state, random)
		const result = turn && applyTurn(state, turn)
		if (!result?.ok) {
			break
		}
		state = result.value.state
	}
	return out
}

describe("chooseTurn, medium", () => {
	// The capture is on offer, and the stepping stone on 0,2 is another turn.
	const offer = position({ A: ["2,3", "0,2"], B: ["2,4"] }, "A")

	test("plays a step on a miss and the capture otherwise, as `random` says", () => {
		expect(chooseTurn("medium", offer, () => 0.1)?.path).not.toEqual([id("2,3"), id("2,5")])
		expect(chooseTurn("medium", offer, () => 0.5)?.path).toEqual([id("2,3"), id("2,5")])
	})

	test("misses about one capture in five", () => {
		const random = rng(9)
		let missed = 0
		for (let i = 0; i < 2000; i++) {
			const turn = chooseTurn("medium", offer, random)
			missed += turn?.path.length === 2 && turn.path[1] !== id("2,5") ? 1 : 0
		}
		expect(missed / 2000).toBeGreaterThan(0.15)
		expect(missed / 2000).toBeLessThan(0.25)
	})

	test("takes the longer multi-jump when it does not miss", () => {
		const state = position({ A: ["2,2", "4,3"], B: ["2,3", "2,5", "4,4"] }, "A")
		expect(chooseTurn("medium", state, () => 0.5)?.path).toEqual([id("2,2"), id("2,4"), id("2,6")])
	})

	test("never hands the player a capture when a safe turn exists", () => {
		const positions = [...quietPositions(4, 60), ...quietPositions(8, 60)]
		const mixed = positions.filter((state) => {
			const safe = safeTurns(state).length
			return safe > 0 && safe < legalTurns(state).length
		})
		// Without a mix of safe and unsafe turns the test would prove nothing.
		expect(mixed.length).toBeGreaterThan(5)
		for (const state of mixed) {
			for (const value of [0, 0.5, 0.99]) {
				expect(safeTurns(state)).toContainEqual(chooseTurn("medium", state, () => value)!)
			}
		}
	})

	test("takes a capture on offer rather than hand the player a DAM, unless it misses on purpose", () => {
		const offers: Array<GameState> = []
		for (const seed of [1, 2, 3, 5, 7, 13]) {
			const random = rng(seed)
			let state = initialState(defaultSetup.rules, "A")
			for (let i = 0; i < 80; i++) {
				if (capturesOn(state) && !state.pendingDam) {
					offers.push(state)
				}
				const turn = chooseTurn("easy", state, random)
				const result = turn && applyTurn(state, turn)
				if (!result?.ok) {
					break
				}
				state = result.value.state
			}
		}
		expect(offers.length).toBeGreaterThan(10)
		for (const state of offers) {
			for (const value of [0.5, 0.99]) {
				const result = applyTurn(
					state,
					chooseTurn("medium", state, () => value)!,
				)
				expect(result.ok && result.value.state.pendingDam?.against).not.toBe(state.turn)
			}
		}
	})

	test("is deterministic for a fixed random", () => {
		const state = initialState(defaultSetup.rules, "A")
		expect(chooseTurn("medium", state, rng(3))).toEqual(chooseTurn("medium", state, rng(3)))
		expect(legalTurns(state)).toContainEqual(chooseTurn("medium", state, rng(3))!)
	})
})

describe("chooseTurn, hard", () => {
	// A steps 1,3 to 0,4. Whatever B answers, A then jumps twice. Seat A has no capture today.
	const tactic = position({ A: ["1,3", "3,3", "0,5"], B: ["2,5", "1,5"] }, "A")
	const setup = [id("1,3"), id("0,4")]

	test("finds a step that sets up a double capture, which easy misses", () => {
		expect(capturesOn(tactic)).toBe(false)
		for (const value of [0, 0.3, 0.6, 0.99]) {
			expect(chooseTurn("hard", tactic, () => value)?.path).toEqual(setup)
		}
		const easy = [0, 0.2, 0.4, 0.6, 0.8, 0.99].map(
			(value) => chooseTurn("easy", tactic, () => value)?.path,
		)
		expect(easy.some((path) => path?.join() !== setup.join())).toBe(true)
	})

	test("takes a capture that is taken back rather than hand over a DAM", () => {
		// 2,3 takes 2,4 and 2,6 takes it back: even in stones. A step is even too, until the DAM takes 3 more.
		const state = position({ A: ["2,3", "0,2"], B: ["2,4", "2,6", "2,7"] }, "A")
		for (const value of [0, 0.5, 0.99]) {
			expect(chooseTurn("hard", state, () => value)?.path).toEqual([id("2,3"), id("2,5")])
		}
	})

	test("is deterministic for a fixed random", () => {
		const state = initialState(defaultSetup.rules, "A")
		expect(chooseTurn("hard", state, rng(3))).toEqual(chooseTurn("hard", state, rng(3)))
		expect(legalTurns(state)).toContainEqual(chooseTurn("hard", state, rng(3))!)
	})

	/** A seeded game of hard against easy. Returns who won, and how long hard took on its slowest turn. */
	const duel = (hard: Seat, seed: number) => {
		const random = rng(seed)
		let state = initialState(defaultSetup.rules, "A")
		let slowest = 0
		let missed = 0
		for (let plies = 0; plies < 500; plies++) {
			if (state.pendingDam) {
				const claimed = claimDam(
					state,
					state.turn,
					chooseDam(state, random, state.turn === hard ? "hard" : "easy"),
				)
				state = claimed.ok ? claimed.value : state
			}
			const end = outcome(state)
			if (end.kind !== "ongoing") {
				return { end, slowest, missed }
			}
			const level = state.turn === hard ? "hard" : "easy"
			const start = performance.now()
			const turn = chooseTurn(level, state, random)
			if (level === "hard") {
				slowest = Math.max(slowest, performance.now() - start)
			}
			const result = turn && applyTurn(state, turn)
			if (!result?.ok) {
				throw new Error("the bot played a turn the engine refuses")
			}
			missed += level === "hard" && result.value.missedCapture ? 1 : 0
			state = result.value.state
		}
		throw new Error("the game did not end")
	}

	test("beats easy in most of a fixed set of games, and never misses a capture", () => {
		const games = [1, 2, 3, 4, 5, 6].map((seed) => duel(seed % 2 === 0 ? "A" : "B", seed))
		const wins = games.filter(
			({ end }, i) => end.kind === "win" && end.winner === (i % 2 === 0 ? "B" : "A"),
		)
		expect(wins.length).toBeGreaterThan(games.length / 2)
		expect(games.every(({ missed }) => missed === 0)).toBe(true)
	}, 60_000)

	test("takes under 300 ms on the opening and on a busy middle game", () => {
		const opening = initialState(defaultSetup.rules, "A")
		// 12 plies of easy against itself, as far as nobody has been captured.
		const middle = quietPositions(2, 12).at(-1)!
		expect(middle.board.size).toBeGreaterThan(24)
		for (const state of [opening, middle]) {
			const start = performance.now()
			chooseTurn("hard", state, rng(1))
			expect(performance.now() - start).toBeLessThan(300)
		}
	})
})

describe("chooseDam", () => {
	const stonesOf = (state: GameState, seat: Seat) =>
		[...state.board].flatMap(([point, s]) => (s.seat === seat ? [point] : []))

	test("picks damPenalty distinct stones of the opponent", () => {
		// B steps away from a capture, so A may take 3 of its 4 stones.
		const state = position({ A: ["2,3"], B: ["2,4", "0,6", "4,6", "1,6"] }, "B")
		const missed = applyTurn(state, { seat: "B", path: [id("0,6"), id("0,5")] })
		if (!missed.ok) {
			throw new Error("the step is legal")
		}
		const picked = chooseDam(missed.value.state, rng(1), "easy")
		expect(picked).toHaveLength(3)
		expect(new Set(picked).size).toBe(3)
		const theirs = stonesOf(missed.value.state, "B")
		expect(picked.every((point) => theirs.includes(point))).toBe(true)
	})

	test("is capped at the stones left", () => {
		const state = position({ A: ["2,3"], B: ["2,4", "0,6"] }, "B")
		const missed = applyTurn(state, { seat: "B", path: [id("0,6"), id("0,5")] })
		if (!missed.ok) {
			throw new Error("the step is legal")
		}
		expect(missed.value.state.pendingDam?.count).toBe(2)
		expect([...chooseDam(missed.value.state, rng(1), "easy")].sort()).toEqual(
			stonesOf(missed.value.state, "B").sort(),
		)
	})

	test.each(levels)("is empty with no pending DAM at the %s level", (level) => {
		expect(chooseDam(initialState(defaultSetup.rules, "A"), rng(1), level)).toEqual([])
	})

	/** B steps away from a capture and A may take 3 of its 4 stones, one of them a king. */
	const missedWithKing = () => {
		const state = position({ A: ["2,3"], B: ["2,4", "0,6", "4,6", "1,6"] }, "B")
		const king = { ...state, board: new Map(state.board).set(id("4,6"), { seat: "B", king: true }) }
		const missed = applyTurn(king, { seat: "B", path: [id("0,6"), id("0,5")] })
		if (!missed.ok) {
			throw new Error("the step is legal")
		}
		return missed.value.state
	}

	test("hard takes the king first, then the most advanced stones, whatever random says", () => {
		const state = missedWithKing()
		const picked = chooseDam(state, rng(1), "hard")
		expect(picked).toEqual([id("4,6"), id("2,4"), id("0,5")])
		expect(chooseDam(state, rng(2), "hard")).toEqual(picked)
		expect(claimDam(state, "A", picked).ok).toBe(true)
	})

	test.each(["easy", "medium"] as const)("%s still follows random", (level) => {
		const state = missedWithKing()
		const theirs = stonesOf(state, "B")
		let up = 0
		let down = 1
		expect(chooseDam(state, () => (up += 0.01), level)).toEqual(theirs.slice(0, 3))
		expect(chooseDam(state, () => (down -= 0.01), level)).toEqual(theirs.slice(1).reverse())
	})
})

describe("bot source", () => {
	/** The first random value picks who starts: 0 is seat A, 0.9 is seat B. The rest come from `rest`. */
	const startingWith = (seat: Seat, rest: () => number) => {
		const first = seat === "A" ? 0 : 0.9
		let calls = 0
		return () => (calls++ === 0 ? first : rest())
	}

	const views = (events: Array<MatchEvent>): Array<MatchView> =>
		events.flatMap((event) => ("view" in event ? [event.view] : []))
	const damsIn = (events: Array<MatchEvent>) =>
		events.flatMap((event) =>
			Predicate.isTagged(event, "played") && event.step.kind === "dam" ? [event.step] : [],
		)

	test.each(levels)(
		"plays a whole game at the %s level with no rejection",
		(level) => {
			const random = rng(11)
			const source = localSource(defaultSetup, "A")
			let view: MatchView | undefined
			let rejected = 0
			source.subscribe((event) => {
				if ("view" in event) {
					view = event.view
				}
				if (Predicate.isTagged(event, "rejected")) {
					rejected += 1
				}
			})
			let plies = 0
			while (view?.status === "playing") {
				expect(plies++).toBeLessThan(3000)
				if (view.game.pendingDam) {
					source.claimDam(chooseDam(view.game, random, level))
				}
				const turn = chooseTurn(level, view.game, random)
				expect(turn).toBeDefined()
				source.submitTurn(turn?.path ?? [])
			}
			expect(rejected).toBe(0)
			expect(view?.status).toBe("ended")
		},
		60_000,
	)

	/** The human steps whenever it can, so a capture on offer is a missed one. Returns once the bot has claimed a DAM. */
	const stepUntilDam = async (source: MatchSource, events: Array<MatchEvent>) => {
		for (let plies = 0; plies < 400 && damsIn(events).length === 0; plies++) {
			await settle()
			const view = views(events).at(-1)
			if (!view || view.status !== "playing") {
				return
			}
			if (view.game.turn === "A") {
				const turns = legalTurns(view.game)
				const step = turns.find((turn) => {
					const result = applyTurn(view.game, turn)
					return result.ok && result.value.captured.length === 0
				})
				source.submitTurn((step ?? turns[0])!.path)
			}
		}
		await settle()
	}

	test("the bot calls DAM when the human misses a capture, and `you` is the human's seat", async () => {
		const source = botSource(defaultSetup, "A", { random: startingWith("B", rng(5)), delayMs: 0 })
		const events: Array<MatchEvent> = []
		source.subscribe((event) => events.push(event))
		await stepUntilDam(source, events)
		const dams = damsIn(events)
		expect(dams.length).toBeGreaterThan(0)
		expect(dams.every((step) => step.seat === "B")).toBe(true)
		expect(events.some((event) => Predicate.isTagged(event, "rejected"))).toBe(false)
		expect(views(events).every((v) => v.you === "A")).toBe(true)
	})

	test("unsubscribing during the bot's DAM claim stops its turn", async () => {
		const source = botSource(defaultSetup, "A", { random: startingWith("B", rng(5)), delayMs: 0 })
		const events: Array<MatchEvent> = []
		let stop = () => {}
		stop = source.subscribe((event) => {
			events.push(event)
			if (Predicate.isTagged(event, "played") && event.step.kind === "dam") {
				stop()
			}
		})
		await stepUntilDam(source, events)
		expect(damsIn(events)).toHaveLength(1)
		await settle()
		// A fresh snapshot shows the DAM taken and the bot still to move: it did not play its turn.
		const fresh: Array<MatchEvent> = []
		source.subscribe((event) => fresh.push(event))()
		const snapshot = views(fresh)[0]!
		expect(snapshot.game.turn).toBe("B")
		expect(snapshot.game.pendingDam).toBeNull()
		expect(snapshot.seq).toBe(views(events).at(-1)!.seq)
	})

	test.each(levels)(
		"a bot at the %s level against a player plays a whole game with no rejection",
		async (level: Level) => {
			const random = rng(21)
			const source = botSource(defaultSetup, "A", { level, random, delayMs: 0 })
			const events: Array<MatchEvent> = []
			source.subscribe((event) => events.push(event))
			let view = views(events).at(-1)
			for (let waits = 0; view?.status === "playing" && waits < 20_000; waits++) {
				if (view.you === view.game.turn) {
					if (view.game.pendingDam) {
						source.claimDam(chooseDam(view.game, random, level))
					}
					source.submitTurn(chooseTurn("easy", views(events).at(-1)!.game, random)!.path)
				}
				await Bun.sleep(1)
				view = views(events).at(-1)
			}
			expect(view?.status).toBe("ended")
			expect(events.some((event) => Predicate.isTagged(event, "rejected"))).toBe(false)
			// The computer's card names the level, the human's says You.
			expect(view?.seats.B.name).toContain(levelName(level).toLowerCase())
		},
		60_000,
	)

	test("a bot with no level is easy", () => {
		const source = botSource(defaultSetup, "A", { delayMs: 0 })
		const events: Array<MatchEvent> = []
		source.subscribe((event) => events.push(event))()
		expect(views(events)[0]?.seats.B.name).toContain(levelName("easy").toLowerCase())
	})

	test("unsubscribing cancels a pending bot move", async () => {
		const source = botSource(defaultSetup, "A", { random: startingWith("B", rng(1)), delayMs: 20 })
		const events: Array<MatchEvent> = []
		const stop = source.subscribe((event) => events.push(event))
		expect(views(events).map((v) => v.you)).toEqual(["A"])
		stop()
		await Bun.sleep(50)
		expect(events).toHaveLength(1)
	})

	test("the human cannot move for the bot", async () => {
		const source = botSource(defaultSetup, "A", { random: startingWith("B", rng(1)), delayMs: 20 })
		const events: Array<MatchEvent> = []
		const stop = source.subscribe((event) => events.push(event))
		const first = views(events)[0]!.game
		source.submitTurn(legalTurns(first)[0]!.path)
		stop()
		expect(events).toHaveLength(1)
	})
})
