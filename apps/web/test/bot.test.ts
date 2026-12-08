import { describe, expect, test } from "bun:test"
import { applyTurn, customRules, initialState, legalTurns, positionKey } from "@damdaman/engine"
import type { GameState, PointId, Seat } from "@damdaman/engine"
import { Predicate } from "effect"
import { botSource } from "../src/match/bot-source"
import { chooseDam, chooseTurn } from "../src/match/bot"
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

describe("chooseTurn", () => {
	test("takes a capture over a step", () => {
		const state = position({ A: ["2,3", "0,2"], B: ["2,4"] }, "A")
		expect(legalTurns(state).length).toBeGreaterThan(1)
		for (const value of [0, 0.5, 0.99]) {
			expect(chooseTurn(state, () => value)?.path).toEqual([id("2,3"), id("2,5")])
		}
	})

	test("takes the longer multi-jump over the shorter one", () => {
		// 2,2 jumps twice down the middle column. 4,3 jumps once down the right column.
		const state = position({ A: ["2,2", "4,3"], B: ["2,3", "2,5", "4,4"] }, "A")
		for (const value of [0, 0.5, 0.99]) {
			expect(chooseTurn(state, () => value)?.path).toEqual([id("2,2"), id("2,4"), id("2,6")])
		}
	})

	test("is deterministic for a fixed random", () => {
		const state = initialState(defaultSetup.rules, "A")
		expect(chooseTurn(state, rng(3))).toEqual(chooseTurn(state, rng(3)))
		expect(legalTurns(state)).toContainEqual(chooseTurn(state, rng(3))!)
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
		const picked = chooseDam(missed.value.state, rng(1))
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
		expect([...chooseDam(missed.value.state, rng(1))].sort()).toEqual(
			stonesOf(missed.value.state, "B").sort(),
		)
	})

	test("is empty with no pending DAM", () => {
		expect(chooseDam(initialState(defaultSetup.rules, "A"), rng(1))).toEqual([])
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

	test("plays a whole game of bot against bot with no rejection", () => {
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
				source.claimDam(chooseDam(view.game, random))
			}
			const turn = chooseTurn(view.game, random)
			expect(turn).toBeDefined()
			source.submitTurn(turn?.path ?? [])
		}
		expect(rejected).toBe(0)
		expect(view?.status).toBe("ended")
	})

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

	test("a bot against a chooseTurn player plays a whole game with no rejection", async () => {
		const random = rng(21)
		const source = botSource(defaultSetup, "A", { random, delayMs: 0 })
		const events: Array<MatchEvent> = []
		source.subscribe((event) => events.push(event))
		let view = views(events).at(-1)
		for (let waits = 0; view?.status === "playing" && waits < 20_000; waits++) {
			if (view.you === view.game.turn) {
				if (view.game.pendingDam) {
					source.claimDam(chooseDam(view.game, random))
				}
				source.submitTurn(chooseTurn(views(events).at(-1)!.game, random)!.path)
			}
			await Bun.sleep(1)
			view = views(events).at(-1)
		}
		expect(view?.status).toBe("ended")
		expect(events.some((event) => Predicate.isTagged(event, "rejected"))).toBe(false)
	}, 30_000)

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
