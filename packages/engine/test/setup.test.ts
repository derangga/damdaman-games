import { describe, expect, test } from "bun:test"
import { customRules, initialState, positionKey, presetRules, yOf } from "../src/index"
import type { Mode, PresetName, RulesConfig } from "../src/index"

const base = (mode: Mode): RulesConfig => ({
	mode,
	backwardMove: false,
	mustCapture: false,
	damPenalty: 3,
	mustContinueJump: true,
	king: "oddSteps",
	promotionTarget: mode === 16 ? "apex" : "farRow",
	drawAfterQuietMoves: 100,
})

const table = (mode: Mode): Record<PresetName, RulesConfig> => ({
	klasik: base(mode),
	"wajib-makan": { ...base(mode), mustCapture: true },
	"raja-terbang": { ...base(mode), king: "flying", backwardMove: true },
})

describe("rules", () => {
	for (const mode of [16, 10] as const) {
		for (const name of ["klasik", "wajib-makan", "raja-terbang"] as const) {
			test(`${name} on ${mode} stones matches the preset table`, () => {
				expect(presetRules(name, mode)).toEqual(table(mode)[name])
			})
		}
	}

	test("custom options fill the defaults, and the default mode is 16", () => {
		expect(customRules({})).toEqual(base(16))
		expect(customRules({ damPenalty: 1, king: "none" })).toEqual({
			...base(16),
			damPenalty: 1,
			king: "none",
		})
	})

	test("the 10-stone board promotes on the far row even when asked for apex", () => {
		expect(customRules({ mode: 10, promotionTarget: "apex" }).promotionTarget).toBe("farRow")
		expect(customRules({ mode: 16, promotionTarget: "farRow" }).promotionTarget).toBe("farRow")
	})
})

describe("initialState", () => {
	const count = (mode: Mode, seat: "A" | "B") =>
		[...initialState(customRules({ mode }), "A").board.values()].filter((s) => s.seat === seat)
			.length

	test("16 stones per side on the 37-point board, 10 on the 25-point board", () => {
		expect([count(16, "A"), count(16, "B")]).toEqual([16, 16])
		expect([count(10, "A"), count(10, "B")]).toEqual([10, 10])
	})

	test("A holds the top rows, B the bottom, row y = 4 is empty, no kings", () => {
		for (const mode of [16, 10] as const) {
			const state = initialState(customRules({ mode }), "A")
			for (const [id, stone] of state.board) {
				const y = yOf(id)
				expect(y).not.toBe(4)
				expect(stone).toEqual({ seat: y < 4 ? "A" : "B", king: false })
			}
		}
	})

	test("turn is first, and the counters start at zero", () => {
		const rules = presetRules("klasik", 16)
		const state = initialState(rules, "B")
		expect(state).toEqual({
			rules,
			board: initialState(rules, "A").board,
			turn: "B",
			pendingDam: null,
			quietMoves: 0,
			positions: new Map([[positionKey(state), 1]]),
			ply: 0,
		})
	})
})
