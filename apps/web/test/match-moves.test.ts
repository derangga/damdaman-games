import { describe, expect, test } from "bun:test"
import { customRules, initialState, legalTurns, presetRules } from "@damdaman/engine"
import type { PointId } from "@damdaman/engine"
import { AtomRegistry } from "effect/reactivity"
import { rulesHint } from "../src/match/hint"
import { defaultSetup, localSource } from "../src/match/local-source"
import { moveEntry, recentMoves } from "../src/match/moves"
import type { MoveEntry } from "../src/match/moves"
import { connectMatch, movesAtom, serverAtom } from "../src/match/store"
import type { MatchEvent, MatchSource } from "../src/match/types"
import { inLocale } from "./locale"

const entry = (n: number): MoveEntry => ({ n, seat: "A", text: `${n}`, missed: false })

describe("move list", () => {
	test("recent moves are the last ones, newest first", () => {
		const moves = [1, 2, 3, 4, 5].map(entry)
		expect(recentMoves(moves, 3).map((move) => move.n)).toEqual([5, 4, 3])
		expect(recentMoves([], 3)).toEqual([])
	})

	test("a turn reads from the first point to the last, and a DAM claim says how many it took", () => {
		const game = initialState(customRules({ mode: 10 }), "A")
		const path = ["1,3", "1,4", "1,5"] as Array<PointId>
		expect(
			moveEntry(2, { kind: "turn", seat: "A", path, captured: [], promoted: false }, game),
		).toEqual({
			n: 2,
			seat: "A",
			text: "1,3 → 1,5",
			missed: false,
		})
		expect(
			moveEntry(3, { kind: "dam", seat: "B", points: ["0,0", "1,0"] as Array<PointId> }, game),
		).toMatchObject({ seat: "B", text: "DAM, took 2", missed: false })
		expect(
			inLocale("id", () =>
				moveEntry(3, { kind: "dam", seat: "B", points: ["0,0", "1,0"] as Array<PointId> }, game),
			).text,
		).toBe("DAM, memakan 2")
	})

	test("a turn that left a DAM pending against its mover is a missed capture", () => {
		const game = initialState(customRules({ mode: 10 }), "A")
		const step = {
			kind: "turn",
			seat: "A",
			path: ["1,3", "1,4"] as Array<PointId>,
			captured: [],
			promoted: false,
		} as const
		expect(moveEntry(1, step, { ...game, pendingDam: { against: "A", count: 3 } }).missed).toBe(
			true,
		)
		expect(moveEntry(1, step, { ...game, pendingDam: { against: "B", count: 3 } }).missed).toBe(
			false,
		)
	})

	test("the store records each played turn, oldest first, and a new connection clears them", () => {
		const registry = AtomRegistry.make()
		const actions = connectMatch(registry, localSource(defaultSetup, "A"), { bottom: "A" })
		expect(registry.get(movesAtom)).toEqual([])
		for (const n of [1, 2]) {
			const view = registry.get(serverAtom)!
			const turn = legalTurns(view.game)[0]!
			turn.path.forEach((point) => actions.tap(point))
			actions.play()
			actions.stepDone()
			expect(registry.get(movesAtom)).toHaveLength(n)
		}
		const [first, second] = registry.get(movesAtom)
		expect(first).toMatchObject({ n: 1, seat: "A" })
		expect(second).toMatchObject({ n: 2, seat: "B" })
		connectMatch(registry, localSource(defaultSetup, "A"), { bottom: "A" })
		expect(registry.get(movesAtom)).toEqual([])
	})
})

describe("rules hint", () => {
	test("16 stones: the apex of the opponent's triangle, by seat", () => {
		const rules = presetRules("klasik", 16)
		expect(rulesHint("A", "Sekar", rules)).toBe(
			"You play the ring stones from the bottom. A stone that reaches the far tip of Sekar's triangle, point 2,8, becomes a king.",
		)
		expect(rulesHint("B", "Dimas", rules)).toContain("red stones")
		expect(rulesHint("B", "Dimas", rules)).toContain("point 2,0")
	})

	test("10 stones: the opponent's back row, and no kings when the rules have none", () => {
		const hint = rulesHint("A", "Sekar", presetRules("klasik", 10))
		expect(hint).toContain("any point on Sekar's back row")
		expect(hint).not.toContain("triangle")
		expect(rulesHint("A", "Sekar", customRules({ mode: 16, king: "none" }))).toContain(
			"No stone becomes a king",
		)
	})
})

describe("draw and resign actions", () => {
	const spy = () => {
		const calls: Array<string> = []
		const source: MatchSource = {
			subscribe: () => () => undefined,
			submitTurn: () => undefined,
			claimDam: () => undefined,
			rematch: () => undefined,
			leave: () => undefined,
			resign: () => void calls.push("resign"),
			present: () => void calls.push("present"),
			offerDraw: () => void calls.push("offerDraw"),
			answerDraw: (accept) => void calls.push(`answerDraw ${accept}`),
		}
		return { calls, actions: connectMatch(AtomRegistry.make(), source) }
	}

	test("the actions reach the source", () => {
		const { calls, actions } = spy()
		actions.resign()
		actions.offerDraw()
		actions.answerDraw(true)
		actions.answerDraw(false)
		expect(calls).toEqual(["resign", "offerDraw", "answerDraw true", "answerDraw false"])
	})

	test("the local source ignores them: no event, and the view does not change", () => {
		const source = localSource(defaultSetup, "A")
		const events: Array<MatchEvent> = []
		source.subscribe((event) => events.push(event))
		expect(events.map((event) => event._tag)).toEqual(["snapshot"])
		source.resign()
		source.offerDraw()
		source.answerDraw(true)
		source.answerDraw(false)
		expect(events.map((event) => event._tag)).toEqual(["snapshot"])
	})
})
