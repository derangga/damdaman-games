import { describe, expect, test } from "bun:test"
import {
	applyTurn,
	claimDam,
	initialState,
	legalTurns,
	outcome,
	positionKey,
	presetRules,
} from "../src/index"
import type { GameState } from "../src/index"
import { path, position, turnOf } from "./helpers"

const play = (state: GameState, ...p: Array<string>) => {
	const r = applyTurn(state, turnOf(state.turn, ...p))
	if (!r.ok) {
		throw new Error(`expected ok, got ${r.error.reason}`)
	}
	return r.value.state
}

describe("Winning", () => {
	test("a seat with no stones loses", () => {
		expect(outcome(position({ A: ["2,3"], B: [] }))).toEqual({
			kind: "win",
			winner: "A",
			reason: "no_stones",
		})
		expect(outcome(position({ A: [], B: ["2,3"] }))).toEqual({
			kind: "win",
			winner: "B",
			reason: "no_stones",
		})
	})

	test("a DAM claim that takes the last stones wins for the player to move", () => {
		// A has 3 stones and steps instead of jumping 2,3 over 2,4.
		const missed = play(position({ A: ["2,0", "4,0", "2,3"], B: ["2,4", "0,6"] }), "2,3", "1,3")
		expect(outcome(missed).kind).toBe("ongoing")
		const claimed = claimDam(missed, "B", path("2,0", "4,0", "1,3"))
		if (!claimed.ok) {
			throw new Error(claimed.error.reason)
		}
		expect(outcome(claimed.value)).toEqual({ kind: "win", winner: "B", reason: "no_stones" })
	})

	test("a player to move with stones but no legal turn loses", () => {
		const blocked = position({ A: ["2,8"], B: ["2,7", "2,6", "0,8", "4,8"] })
		expect(legalTurns(blocked)).toEqual([])
		expect(outcome(blocked)).toEqual({ kind: "win", winner: "B", reason: "no_moves" })
	})
})

describe("Draws", () => {
	test("quiet moves reach drawAfterQuietMoves", () => {
		const s0 = position({ A: ["2,3"], B: ["2,6"] }, { drawAfterQuietMoves: 2 })
		const s1 = play(s0, "2,3", "2,4")
		expect(outcome(s1).kind).toBe("ongoing")
		expect(outcome(play(s1, "2,6", "2,5"))).toEqual({ kind: "draw", reason: "quiet_moves" })
	})

	test("the same position with the same player to move 3 times", () => {
		// Two kings shuffle 2,3 <-> 1,3 and 2,5 <-> 1,5, so the start position returns every 4 turns.
		let s = position({ A: ["2,3*"], B: ["2,5*"] })
		const shuffle = [
			["2,3", "1,3"],
			["2,5", "1,5"],
			["1,3", "2,3"],
			["1,5", "2,5"],
		]
		for (let i = 0; i < 8; i++) {
			expect(outcome(s).kind).toBe("ongoing")
			s = play(s, ...shuffle[i % 4]!)
		}
		expect(s.positions.get(positionKey(s))).toBe(3)
		expect(outcome(s)).toEqual({ kind: "draw", reason: "repetition" })
	})
})

describe("Draws and DAM", () => {
	const missable = () =>
		position(
			{ A: ["0,0", "2,0", "4,0", "2,2", "2,3"], B: ["2,4", "0,6"] },
			{ drawAfterQuietMoves: 1 },
		)

	test("a pending DAM claim holds the draw back until the claim is declined", () => {
		const missed = play(missable(), "0,0", "1,1")
		expect(missed.pendingDam).not.toBeNull()
		expect(missed.quietMoves).toBe(1)
		expect(outcome(missed)).toEqual({ kind: "ongoing" })
		const declined = play(missed, "0,6", "0,5")
		expect(declined.pendingDam).toBeNull()
		expect(outcome(declined)).toEqual({ kind: "draw", reason: "quiet_moves" })
	})

	test("a win beats a draw when both hold", () => {
		const blocked = position(
			{ A: ["2,8"], B: ["2,7", "2,6", "0,8", "4,8"] },
			{ drawAfterQuietMoves: 1 },
		)
		expect(outcome({ ...blocked, quietMoves: 1 })).toEqual({
			kind: "win",
			winner: "B",
			reason: "no_moves",
		})
	})
})

describe("Positions", () => {
	test("a capture resets the count to the new position", () => {
		const s = play(position({ A: ["2,3", "0,0"], B: ["2,4", "0,6"] }), "2,3", "2,5")
		expect([...s.positions]).toEqual([[positionKey(s), 1]])
	})

	test("a DAM claim resets the count and the quiet moves", () => {
		const missed = play(
			position({ A: ["0,0", "2,0", "4,0", "2,3"], B: ["2,4", "0,6"] }),
			"2,3",
			"1,3",
		)
		expect(missed.quietMoves).toBe(1)
		expect(missed.positions.size).toBe(2)
		const claimed = claimDam(missed, "B", path("0,0", "2,0", "4,0"))
		if (!claimed.ok) {
			throw new Error(claimed.error.reason)
		}
		expect(claimed.value.quietMoves).toBe(0)
		expect([...claimed.value.positions]).toEqual([[positionKey(claimed.value), 1]])
	})
})

describe("positionKey", () => {
	test("equal for the same stones and turn reached in a different move order", () => {
		const start = position({ A: ["0,0", "2,0"], B: ["2,6", "4,6"] })
		const viaFirst = [
			["0,0", "1,1"],
			["2,6", "2,5"],
			["2,0", "2,1"],
			["4,6", "4,5"],
		].reduce((state, p) => play(state, ...p), start)
		const viaSecond = [
			["2,0", "2,1"],
			["4,6", "4,5"],
			["0,0", "1,1"],
			["2,6", "2,5"],
		].reduce((state, p) => play(state, ...p), start)
		expect(viaFirst.board).not.toBe(viaSecond.board)
		expect(positionKey(viaFirst)).toBe(positionKey(viaSecond))
	})

	test("different when the player to move differs", () => {
		const a = position({ A: ["2,3"], B: ["2,6"] }, {}, "A")
		expect(positionKey(a)).not.toBe(positionKey({ ...a, turn: "B" }))
	})

	test("different when a stone is a king", () => {
		expect(positionKey(position({ A: ["2,3"], B: ["2,6"] }))).not.toBe(
			positionKey(position({ A: ["2,3*"], B: ["2,6"] })),
		)
	})

	test("different when a stone is on another point or seat", () => {
		const key = (A: Array<string>, B: Array<string>) => positionKey(position({ A, B }))
		expect(key(["2,3"], ["2,6"])).not.toBe(key(["2,4"], ["2,6"]))
		expect(key(["2,3"], ["2,6"])).not.toBe(key(["2,6"], ["2,3"]))
	})
})

describe("A full game", () => {
	test("first capture, else first step, ends in a win for A", () => {
		let s = initialState(presetRules("wajib-makan", 16), "A")
		let turns = 0
		for (; turns < 500 && outcome(s).kind === "ongoing"; turns++) {
			const options = legalTurns(s)
			const next =
				options.find((t) => {
					const r = applyTurn(s, t)
					return r.ok && r.value.captured.length > 0
				}) ?? options[0]
			const r = applyTurn(s, next!)
			if (!r.ok) {
				throw new Error(r.error.reason)
			}
			s = r.value.state
		}
		expect(turns).toBeLessThan(500)
		expect(outcome(s)).toEqual({ kind: "win", winner: "A", reason: "no_stones" })
	})
})
