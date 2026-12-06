import { describe, expect, test } from "bun:test"
import { applyTurn, claimDam, legalTurns } from "../src/index"
import type { GameState, RulesConfig } from "../src/index"
import { id, path, position, turnOf } from "./helpers"

const play = (state: GameState, ...p: Array<string>) => {
	const r = applyTurn(state, turnOf(state.turn, ...p))
	if (!r.ok) {
		throw new Error(`expected ok, got ${r.error.reason}`)
	}
	return r.value
}
/** The mover captures, the first way legalTurns lists. */
const capture = (state: GameState) => {
	const turn = legalTurns(state).find((t) => {
		const r = applyTurn(state, t)
		return r.ok && r.value.captured.length > 0
	})
	if (!turn) {
		throw new Error("no capture")
	}
	const r = applyTurn(state, turn)
	if (!r.ok) {
		throw new Error(r.error.reason)
	}
	return r.value
}
const claim = (state: GameState, seat: "A" | "B", ...p: Array<string>) =>
	claimDam(state, seat, path(...p))
const claimReason = (state: GameState, seat: "A" | "B", ...p: Array<string>) => {
	const r = claim(state, seat, ...p)
	return r.ok ? "ok" : r.error.reason
}

// A has a jump 2,3 over 2,4 to 2,5 and four stones; B has two stones.
const missable = (options: Partial<RulesConfig> = {}) =>
	position({ A: ["0,0", "2,0", "4,0", "2,3"], B: ["2,4", "0,6"] }, options)
// A steps away instead of jumping.
const missed = (options: Partial<RulesConfig> = {}) => play(missable(options), "2,3", "1,3")

describe("A missed capture", () => {
	test("a plain step when a capture was possible sets pendingDam", () => {
		const r = missed()
		expect(r.missedCapture).toBe(true)
		expect(r.state.pendingDam).toEqual({ against: "A", count: 3 })
	})

	test("a step with no capture on the board misses nothing", () => {
		const r = play(position({ A: ["2,3"], B: ["0,6"] }), "2,3", "2,4")
		expect(r.missedCapture).toBe(false)
		expect(r.state.pendingDam).toBeNull()
	})

	test("capturing, with any stone that could, misses nothing", () => {
		const r = play(missable(), "2,3", "2,5")
		expect(r.missedCapture).toBe(false)
		expect(r.state.pendingDam).toBeNull()
	})

	test("a capture elsewhere on the board counts as possible for any stone", () => {
		const r = play(missable(), "0,0", "1,1")
		expect(r.missedCapture).toBe(true)
	})

	test("a king that could capture and steps instead is a miss", () => {
		const r = play(position({ A: ["0,0", "2,0", "4,0", "2,3*"], B: ["2,4", "0,6"] }), "2,3", "1,3")
		expect(r.missedCapture).toBe(true)
		expect(r.state.pendingDam).toEqual({ against: "A", count: 3 })
	})

	test("stopping a multi-jump early with a jump left is a miss", () => {
		const s = position(
			{ A: ["0,0", "2,0", "4,0", "2,3"], B: ["2,4", "2,6"] },
			{ mustContinueJump: false },
		)
		const stopped = play(s, "2,3", "2,5")
		expect(stopped.captured).toEqual([id("2,4")])
		expect(stopped.missedCapture).toBe(true)
		expect(stopped.state.pendingDam).toEqual({ against: "A", count: 3 })
		const full = play(s, "2,3", "2,5", "2,7")
		expect(full.missedCapture).toBe(false)
		expect(full.state.pendingDam).toBeNull()
	})

	test("stopping a jump with nothing left to jump is not a miss", () => {
		const r = play(
			position({ A: ["0,0", "2,0", "4,0", "2,3"], B: ["2,4", "0,6"] }, { mustContinueJump: false }),
			"2,3",
			"2,5",
		)
		expect(r.missedCapture).toBe(false)
	})
})

describe("DAM on and off", () => {
	test("damPenalty 0 turns DAM off, the miss is still reported", () => {
		const r = missed({ damPenalty: 0 })
		expect(r.missedCapture).toBe(true)
		expect(r.state.pendingDam).toBeNull()
	})

	test("mustCapture turns DAM off, and a capture cannot be missed", () => {
		const s = missable({ mustCapture: true })
		expect(applyTurn(s, turnOf("A", "2,3", "1,3")).ok).toBe(false)
		const r = play(s, "2,3", "2,5")
		expect(r.missedCapture).toBe(false)
		expect(r.state.pendingDam).toBeNull()
	})

	test("mustCapture with an early stop reports the miss but sets no pendingDam", () => {
		const r = play(
			position({ A: ["2,3"], B: ["2,4", "2,6"] }, { mustCapture: true, mustContinueJump: false }),
			"2,3",
			"2,5",
		)
		expect(r.missedCapture).toBe(true)
		expect(r.state.pendingDam).toBeNull()
	})
})

describe("Who can claim and when", () => {
	test("pendingDam counts up to damPenalty: 1, 2 and 3", () => {
		for (const damPenalty of [1, 2, 3] as const) {
			expect(missed({ damPenalty }).state.pendingDam).toEqual({ against: "A", count: damPenalty })
		}
	})

	test("the claimer removes exactly those stones and still moves", () => {
		const s = missed().state
		const r = claim(s, "B", "0,0", "2,0", "4,0")
		if (!r.ok) {
			throw new Error(r.error.reason)
		}
		expect([...r.value.board.keys()].sort()).toEqual(path("0,6", "1,3", "2,4"))
		expect(r.value.pendingDam).toBeNull()
		expect(r.value.turn).toBe("B")
		expect(r.value.ply).toBe(s.ply)
		expect(r.value.quietMoves).toBe(0)
		expect(s.board.size).toBe(6) // input untouched
		expect(s.pendingDam).not.toBeNull()
	})

	test("a claim resets quietMoves", () => {
		const r = claim({ ...missed().state, quietMoves: 40 }, "B", "0,0", "2,0", "4,0")
		expect(r.ok && r.value.quietMoves).toBe(0)
	})

	test("fewer stones than damPenalty: the count is what is left", () => {
		const s = play(position({ A: ["0,0", "2,3"], B: ["2,4", "0,6"] }), "2,3", "1,3").state
		expect(s.pendingDam).toEqual({ against: "A", count: 2 })
		const r = claim(s, "B", "0,0", "1,3")
		expect(r.ok && r.value.board.size).toBe(2)
	})

	test("a player with 3 stones or fewer loses every stone", () => {
		for (const stones of [["2,3"], ["0,0", "2,3"], ["0,0", "2,0", "2,3"]]) {
			const s = play(position({ A: stones, B: ["2,4", "0,6"] }), "2,3", "1,3").state
			expect(s.pendingDam?.count).toBe(stones.length)
			const left = stones.map((p) => (p === "2,3" ? "1,3" : p))
			const r = claim(s, "B", ...left)
			if (!r.ok) {
				throw new Error(r.error.reason)
			}
			expect([...r.value.board.values()].some((st) => st.seat === "A")).toBe(false)
		}
	})

	test("the chance is gone once the next player moves", () => {
		const after = capture(missed().state) // B moves, no claim
		expect(after.state.pendingDam).toBeNull()
		expect(claimReason(after.state, "A", "0,6")).toBe("no_pending_dam")
	})

	test("moving after a claim leaves no pendingDam", () => {
		const r = claim(missed().state, "B", "0,0", "2,0", "4,0")
		if (!r.ok) {
			throw new Error(r.error.reason)
		}
		expect(capture(r.value).state.pendingDam).toBeNull()
	})

	test("a second claim after a successful claim is no_pending_dam", () => {
		const r = claim(missed().state, "B", "0,0", "2,0", "4,0")
		if (!r.ok) {
			throw new Error(r.error.reason)
		}
		expect(claimReason(r.value, "B", "0,0", "2,0", "4,0")).toBe("no_pending_dam")
	})

	test("the claimer's own miss after claiming sets a fresh pendingDam against them", () => {
		const r = claim(missed().state, "B", "0,0", "2,0", "4,0")
		if (!r.ok) {
			throw new Error(r.error.reason)
		}
		const b = play(r.value, "0,6", "0,5") // B could jump 2,4 over A's 1,3
		expect(b.missedCapture).toBe(true)
		expect(b.state.pendingDam).toEqual({ against: "B", count: 2 })
	})

	test("the next player can miss a capture themselves, replacing A's pendingDam", () => {
		const s = position({ A: ["0,0", "2,0", "4,0", "2,3"], B: ["2,4", "1,4", "0,6"] })
		const a = play(s, "2,3", "1,3").state
		expect(a.pendingDam?.against).toBe("A")
		const b = play(a, "0,6", "0,5") // B could jump 1,4 over 1,3 and does not
		expect(b.missedCapture).toBe(true)
		expect(b.state.pendingDam).toEqual({ against: "B", count: 3 })
	})
})

describe("claimDam errors", () => {
	const s = () => missed().state

	test("no_pending_dam when nothing is pending", () => {
		expect(claimReason(missable(), "A", "0,6")).toBe("no_pending_dam")
	})

	test("no_pending_dam when it is not the claimer's turn or the miss is their own", () => {
		expect(claimReason(s(), "A", "0,6", "2,4", "1,3")).toBe("no_pending_dam")
		const own = { ...s(), turn: "A" as const }
		expect(claimReason(own, "A", "0,0", "2,0", "4,0")).toBe("no_pending_dam")
	})

	test("wrong_count for too few, too many or a repeated point", () => {
		expect(claimReason(s(), "B", "0,0", "2,0")).toBe("wrong_count")
		expect(claimReason(s(), "B", "0,0", "2,0", "4,0", "1,3")).toBe("wrong_count")
		expect(claimReason(s(), "B", "0,0", "0,0", "2,0")).toBe("wrong_count")
	})

	test("not_opponent_stone for an empty point or the claimer's own stone", () => {
		expect(claimReason(s(), "B", "0,0", "2,0", "3,3")).toBe("not_opponent_stone")
		expect(claimReason(s(), "B", "0,0", "2,0", "2,4")).toBe("not_opponent_stone")
	})

	test("the order is no_pending_dam, wrong_count, not_opponent_stone", () => {
		expect(claimReason(s(), "B", "2,4")).toBe("wrong_count") // wrong count wins over a bad stone
		expect(claimReason(s(), "B", "2,4", "3,3", "0,6")).toBe("not_opponent_stone")
	})
})
