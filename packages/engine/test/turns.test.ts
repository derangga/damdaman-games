import { describe, expect, test } from "bun:test"
import { applyTurn, claimDam, customRules, initialState, legalTurns } from "../src/index"
import type { GameState, PointId, RulesConfig, Seat } from "../src/index"
import { has, path, position, reason, turnOf } from "./helpers"

describe("Moving", () => {
	test("a stone moves one step forward to an empty point", () => {
		const s = position({ A: ["2,3"], B: ["0,6"] })
		expect(has(s, "2,3", "2,4")).toBe(true)
		expect(has(s, "2,3", "2,5")).toBe(false)
	})

	test("a stone moves sideways", () => {
		const s = position({ A: ["2,3"], B: ["0,6"] })
		expect(has(s, "2,3", "1,3")).toBe(true)
		expect(has(s, "2,3", "3,3")).toBe(true)
	})

	test("a stone moves diagonally forward", () => {
		const s = position({ A: ["1,3"], B: ["0,6"] })
		expect(has(s, "1,3", "2,4")).toBe(true)
		expect(has(s, "1,3", "0,2")).toBe(false)
	})

	test("seat B moves toward decreasing y", () => {
		const s = position({ A: ["0,2"], B: ["2,5"] }, {}, "B")
		expect(has(s, "2,5", "2,4")).toBe(true)
		expect(has(s, "2,5", "2,6")).toBe(false)
	})

	test("the step target must be empty", () => {
		const s = position({ A: ["2,3", "2,4"], B: ["0,6"] })
		expect(has(s, "2,3", "2,4")).toBe(false)
		expect(reason(s, turnOf("A", "2,3", "2,4"))).toBe("bad_path")
	})

	test("a stone never steps backward by default", () => {
		const s = position({ A: ["2,4"], B: ["0,6"] })
		expect(has(s, "2,4", "2,3")).toBe(false)
		expect(reason(s, turnOf("A", "2,4", "2,3"))).toBe("backward_step")
	})

	test("backwardMove lets a stone step backward", () => {
		const s = position({ A: ["2,4"], B: ["0,6"] }, { backwardMove: true })
		expect(has(s, "2,4", "2,3")).toBe(true)
	})
})

describe("Lines", () => {
	test("a step and a jump follow a triangle cross bar", () => {
		const step = position({ A: ["0,0"], B: ["4,8"] })
		expect(has(step, "0,0", "2,0")).toBe(true)
		const jump = position({ A: ["0,0"], B: ["2,0"] })
		expect(has(jump, "0,0", "4,0")).toBe(true)
		expect(has(jump, "0,0", "2,0")).toBe(false)
	})

	test("seat B steps sideways", () => {
		const s = position({ A: ["0,2"], B: ["2,5"] }, {}, "B")
		expect(has(s, "2,5", "1,5")).toBe(true)
		expect(has(s, "2,5", "3,5")).toBe(true)
	})
})

describe("Capturing", () => {
	test("a stone jumps an adjacent opponent onto the empty point behind it", () => {
		const s = position({ A: ["2,3"], B: ["2,4"] })
		expect(has(s, "2,3", "2,5")).toBe(true)
	})

	test("the jumped stone leaves the board at once", () => {
		const s = position({ A: ["2,3"], B: ["2,4", "0,6"] })
		const r = applyTurn(s, turnOf("A", "2,3", "2,5"))
		if (!r.ok) {
			throw new Error("expected ok")
		}
		expect(r.value.captured).toEqual(path("2,4"))
		expect([...r.value.state.board.keys()].sort()).toEqual(path("0,6", "2,5"))
	})

	test("the point behind must be empty", () => {
		const s = position({ A: ["2,3"], B: ["2,4", "2,5"] })
		expect(has(s, "2,3", "2,5")).toBe(false)
	})

	test("a stone cannot jump its own side", () => {
		const s = position({ A: ["2,3", "2,4"], B: ["0,6"] })
		expect(has(s, "2,3", "2,5")).toBe(false)
		expect(reason(s, turnOf("A", "2,3", "2,5"))).toBe("bad_path")
	})

	test("the jumped stone must be right next to the stone", () => {
		const s = position({ A: ["2,3"], B: ["2,5"] })
		expect(has(s, "2,3", "2,6")).toBe(false)
	})

	test("a jump stays on its line", () => {
		const s = position({ A: ["3,3"], B: ["4,4"] })
		expect(has(s, "3,3", "5,5")).toBe(false)
		for (const t of legalTurns(s)) {
			const r = applyTurn(s, t)
			expect(r.ok && r.value.captured).toEqual([])
		}
	})

	test("a capture may go backward even when backwardMove is false", () => {
		const s = position({ A: ["2,4"], B: ["2,3"] })
		expect(has(s, "2,4", "2,2")).toBe(true)
	})

	test("capturing is optional by default", () => {
		const s = position({ A: ["2,3"], B: ["2,4"] })
		expect(has(s, "2,3", "2,5")).toBe(true)
		expect(has(s, "2,3", "1,3")).toBe(true)
	})

	test("mustCapture leaves only capturing turns when a capture exists", () => {
		const s = position({ A: ["2,3"], B: ["2,4"] }, { mustCapture: true })
		expect(legalTurns(s).map((t) => t.path.join(" "))).toEqual(["2,3 2,5"])
		expect(reason(s, turnOf("A", "2,3", "1,3"))).toBe("must_capture")
	})

	test("mustCapture allows plain steps when no capture exists", () => {
		const s = position({ A: ["2,3"], B: ["0,6"] }, { mustCapture: true })
		expect(has(s, "2,3", "2,4")).toBe(true)
	})
})

describe("Multi-jumps", () => {
	const chain = () => position({ A: ["2,3"], B: ["2,4", "2,6"] })

	test("a stone that can capture again must keep jumping", () => {
		const s = chain()
		expect(has(s, "2,3", "2,5", "2,7")).toBe(true)
		expect(has(s, "2,3", "2,5")).toBe(false)
		expect(reason(s, turnOf("A", "2,3", "2,5"))).toBe("must_continue_jump")
	})

	test("a multi-jump captures every jumped stone", () => {
		const r = applyTurn(chain(), turnOf("A", "2,3", "2,5", "2,7"))
		if (!r.ok) {
			throw new Error("expected ok")
		}
		expect(r.value.captured).toEqual(path("2,4", "2,6"))
		expect([...r.value.state.board.keys()]).toEqual(path("2,7"))
	})

	test("with several ways to go on, each full path is its own turn", () => {
		const s = position({ A: ["2,3"], B: ["2,4", "3,5", "1,5"] })
		const long = legalTurns(s)
			.filter((t) => t.path.length > 2)
			.map((t) => t.path.join(" "))
		expect(long.sort()).toEqual(["2,3 2,5 0,5", "2,3 2,5 4,5"])
	})

	test("a multi-jump never jumps the same stone twice", () => {
		const s = position({ A: ["2,3"], B: ["2,4"] })
		expect(has(s, "2,3", "2,5")).toBe(true)
		expect(reason(s, turnOf("A", "2,3", "2,5", "2,3"))).toBe("bad_path")
	})

	test("a multi-jump may land back on its own start point", () => {
		const s = position({ A: ["2,3"], B: ["2,4", "3,5", "4,4", "3,3"] })
		expect(has(s, "2,3", "2,5", "4,5", "4,3", "2,3")).toBe(true)
		const r = applyTurn(s, turnOf("A", "2,3", "2,5", "4,5", "4,3", "2,3"))
		if (!r.ok) {
			throw new Error("expected ok")
		}
		expect(r.value.captured).toHaveLength(4)
		expect([...r.value.state.board.keys()]).toEqual(path("2,3"))
	})

	test("only the stone that captured keeps jumping", () => {
		const s = position({ A: ["2,3", "0,3"], B: ["2,4", "0,4"] })
		const r = applyTurn(s, turnOf("A", "2,3", "2,5"))
		if (!r.ok) {
			throw new Error("expected ok")
		}
		expect(r.value.state.turn).toBe("B")
		expect(legalTurns(s).some((t) => t.path[0] === "2,3" && t.path.length > 2)).toBe(false)
	})

	test("with mustContinueJump false a player may stop after any capture", () => {
		const s = position({ A: ["2,3"], B: ["2,4", "2,6"] }, { mustContinueJump: false })
		expect(has(s, "2,3", "2,5")).toBe(true)
		expect(has(s, "2,3", "2,5", "2,7")).toBe(true)
	})
})

describe("applyTurn", () => {
	const s = position({ A: ["2,3"], B: ["2,4", "0,6"] })

	test("a step flips the turn, counts a ply and a quiet move", () => {
		const r = applyTurn(position({ A: ["2,3"], B: ["0,6"] }), turnOf("A", "2,3", "2,4"))
		if (!r.ok) {
			throw new Error("expected ok")
		}
		expect(r.value).toMatchObject({ captured: [], promoted: false, missedCapture: false })
		expect(r.value.state).toMatchObject({ turn: "B", ply: 1, quietMoves: 1 })
	})

	test("a capture resets quietMoves", () => {
		const r = applyTurn({ ...s, quietMoves: 7 }, turnOf("A", "2,3", "2,5"))
		if (!r.ok) {
			throw new Error("expected ok")
		}
		expect(r.value.state).toMatchObject({ turn: "B", ply: 1, quietMoves: 0 })
	})

	test("IllegalTurn not_your_turn", () => {
		expect(reason(s, turnOf("B", "0,6", "0,5"))).toBe("not_your_turn")
	})

	test("IllegalTurn not_your_stone", () => {
		expect(reason(s, turnOf("A", "1,3", "1,4"))).toBe("not_your_stone")
		expect(reason(s, turnOf("A", "2,4", "2,5"))).toBe("not_your_stone")
	})

	test("IllegalTurn not_your_turn wins over a bad path", () => {
		expect(reason(s, { seat: "B", path: [] })).toBe("not_your_turn")
	})

	test("IllegalTurn bad_path for fewer than 2 points, before not_your_stone", () => {
		expect(reason(s, { seat: "A", path: [] })).toBe("bad_path")
		expect(reason(s, turnOf("A", "1,3"))).toBe("bad_path")
	})

	test("IllegalTurn bad_path", () => {
		const bad = (...p: Array<string>) => reason(s, turnOf("A", ...p))
		expect(bad("2,3")).toBe("bad_path")
		expect(bad("2,3", "2,4", "2,5")).toBe("bad_path") // a step then more
		expect(bad("2,3", "1,3", "1,4")).toBe("bad_path")
		expect(bad("2,3", "0,5")).toBe("bad_path") // not adjacent
		expect(bad("2,3", "2,4")).toBe("bad_path") // occupied
		expect(bad("2,3", "2,5", "2,6")).toBe("bad_path") // a jump then a step
		expect(bad("2,3", "2,5", "2,7")).toBe("bad_path") // jumps an empty point
		expect(bad("2,3", "1,3", "0,3")).toBe("bad_path")
		expect(bad("2,3", "9,9")).toBe("bad_path")
	})

	test("IllegalTurn backward_step, must_capture and must_continue_jump", () => {
		expect(reason(position({ A: ["2,4"], B: ["0,6"] }), turnOf("A", "2,4", "2,3"))).toBe(
			"backward_step",
		)
		expect(
			reason(
				position({ A: ["2,3"], B: ["2,4"] }, { mustCapture: true }),
				turnOf("A", "2,3", "1,3"),
			),
		).toBe("must_capture")
		expect(reason(position({ A: ["2,3"], B: ["2,4", "2,6"] }), turnOf("A", "2,3", "2,5"))).toBe(
			"must_continue_jump",
		)
	})
})

describe("legalTurns and applyTurn agree", () => {
	// mulberry32: a small seeded PRNG so a failure replays
	const prng = (seed: number) => () => {
		seed = (seed + 0x6d_2b_79_f5) | 0
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
	const snapshot = (st: GameState) =>
		JSON.stringify({ ...st, board: [...st.board], positions: [...st.positions] })
	const configs: Array<Partial<RulesConfig>> = [
		{},
		{ damPenalty: 1 },
		{ mustCapture: true },
		{ backwardMove: true },
		{ mustContinueJump: false, backwardMove: true },
		{ promotionTarget: "farRow" },
		{ promotionTarget: "farRow", king: "flying", backwardMove: true },
	]

	test("applyTurn accepts every legal turn on 1,000 random reachable positions", () => {
		const random = prng(20)
		let seen = 0
		let claims = 0
		const stonesOf = (st: GameState, seat: Seat) =>
			[...st.board].filter(([, stone]) => stone.seat === seat)
		const kingTurns = { oddSteps: 0, flying: 0, none: 0 }
		for (const mode of [16, 10] as const) {
			for (const config of configs) {
				let positions = 0
				while (positions < 130) {
					let state = initialState(customRules({ ...config, mode }), "A")
					for (let ply = 0; ply < 80; ply++) {
						const dam = state.pendingDam
						if (dam && random() < 0.5) {
							// deterministic pick: the first stones of the player who missed, in board order
							const points = stonesOf(state, dam.against)
								.slice(0, dam.count)
								.map(([point]) => point)
							const claimed = claimDam(state, state.turn, points)
							if (!claimed.ok) {
								throw new Error(claimed.error.reason)
							}
							expect(stonesOf(claimed.value, dam.against).length).toBe(
								stonesOf(state, dam.against).length - dam.count,
							)
							expect(claimed.value.pendingDam).toBeNull()
							state = claimed.value
							claims++
						}
						const turns = legalTurns(state)
						if (turns.length === 0) {
							break
						}
						expect(new Set(turns.map((t) => t.path.join(" "))).size).toBe(turns.length)
						const before = snapshot(state)
						const results = turns.map((t) => applyTurn(state, t))
						expect(snapshot(state)).toBe(before)
						for (const r of results) {
							expect(r.ok).toBe(true)
							if (r.ok) {
								const count = (st: GameState) => st.board.size
								expect(count(r.value.state)).toBe(count(state) - r.value.captured.length)
								for (const seat of ["A", "B"] as const) {
									expect(stonesOf(r.value.state, seat).length).toBeLessThanOrEqual(
										stonesOf(state, seat).length,
									)
								}
								const next = r.value.state.pendingDam
								expect(next === null || next.against === state.turn).toBe(true)
								// DAM is on when damPenalty > 0 and mustCapture is false
								expect(r.value.state.pendingDam !== null).toBe(
									r.value.missedCapture && state.rules.damPenalty > 0 && !state.rules.mustCapture,
								)
							}
						}
						positions++
						seen++
						// positions where a king can slide: kings must actually show up under each king rule
						if (turns.some((t) => state.board.get(t.path[0] as PointId)?.king)) {
							kingTurns[state.rules.king]++
						}
						const pick = results[Math.floor(random() * results.length)]
						if (!pick?.ok) {
							throw new Error("expected ok")
						}
						state = pick.value.state
					}
				}
			}
		}
		expect(seen).toBeGreaterThanOrEqual(1000)
		expect(claims).toBeGreaterThan(0)
		expect(kingTurns.oddSteps).toBeGreaterThan(0)
		expect(kingTurns.flying).toBeGreaterThan(0)
	})
})
