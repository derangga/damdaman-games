import { describe, expect, test } from "bun:test"
import { applyTurn, claimDam, outcome, pointId } from "@damdaman/engine"
import type { GameState } from "@damdaman/engine"
import { LESSONS, startState } from "../src/tutorial/lessons"

const p = pointId
// Any 3 of B's stones in lesson 3 will do: the engine only counts them.
const THREE_B = [p(3, 6), p(3, 7), p(1, 6)]

/** Plays every step of lesson `i` on the engine and returns the state after each one. */
const replay = (i: number) => {
	const lesson = LESSONS[i]!
	let state = startState(lesson)
	const states: Array<GameState> = []
	for (const step of lesson.steps) {
		if (step.kind === "refused") {
			const result = applyTurn(state, { seat: state.turn, path: step.path })
			expect(result).toMatchObject({ ok: false, error: { reason: "backward_step" } })
		} else if (step.kind === "dam") {
			const result = claimDam(state, state.turn, THREE_B)
			expect(result.ok).toBe(true)
			if (result.ok) {
				state = result.value
			}
		} else if (step.kind === "replyDam") {
			const result = claimDam(state, state.turn, step.points)
			expect(result.ok).toBe(true)
			if (result.ok) {
				state = result.value
			}
		} else {
			const result = applyTurn(state, { seat: state.turn, path: step.path })
			expect(result.ok).toBe(true)
			if (result.ok) {
				state = result.value.state
			}
		}
		states.push(state)
	}
	return states
}

describe("tutorial lessons", () => {
	test("there are four lessons", () => {
		expect(LESSONS).toHaveLength(4)
	})

	for (const [i, lesson] of LESSONS.entries()) {
		test(`lesson ${i + 1} plays through the engine and stays ongoing until its last step`, () => {
			const states = replay(i)
			for (const state of states.slice(0, -1)) {
				expect(outcome(state).kind).toBe("ongoing")
			}
			expect(lesson.title()).not.toBe("")
			expect(lesson.done()).not.toBe("")
		})
	}

	test("lesson 1 ends with the capture of the stone on 1,4", () => {
		const last = replay(0).at(-1)!
		expect(last.board.has(p(1, 4))).toBe(false)
		expect(last.board.get(p(1, 5))?.seat).toBe("A")
	})

	test("lesson 2 jumps two stones in one turn", () => {
		const last = replay(1).at(-1)!
		expect([p(2, 3), p(2, 5)].some((id) => last.board.has(id))).toBe(false)
	})

	test("lesson 3 leaves a DAM for the player to call, then claims it", () => {
		const states = replay(2)
		expect(states[1]!.pendingDam).toEqual({ against: "B", count: 3 })
		expect(states[2]!.pendingDam).toBeNull()
		expect(states[2]!.board.has(p(3, 6))).toBe(false)
	})

	test("lesson 4 promotes on 2,8, then the king slides 3 points", () => {
		const states = replay(3)
		expect(states[0]!.board.get(p(2, 8))).toEqual({ seat: "A", king: true })
		expect(states[2]!.board.get(p(2, 5))).toEqual({ seat: "A", king: true })
	})

	test("lesson 4 says the clock: the bank in minutes and the increment in seconds", () => {
		expect(LESSONS[3]!.done()).toContain("5 minutes")
		expect(LESSONS[3]!.done()).toContain("5 seconds")
	})
})
