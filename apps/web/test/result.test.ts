import { describe, expect, test } from "bun:test"
import { initialState, presetRules } from "@damdaman/engine"
import { defaultSetup } from "../src/match/local-source"
import { matchLine } from "../src/app/result-line"
import { inLocale } from "./locale"

const game = { ...initialState(presetRules("klasik", 16), "A"), ply: 42 }
const clock = { startedAt: 1_000_000, serverNow: 1_000_000 + (11 * 60 + 24) * 1000 }

describe("match line", () => {
	test("names the real preset, the stones, the moves and the length", () => {
		expect(matchLine({ setup: defaultSetup, game, ...clock })).toBe(
			"Klasik, 16 stones, 42 moves, 11:24",
		)
		expect(inLocale("id", () => matchLine({ setup: defaultSetup, game, ...clock }))).toBe(
			"Klasik, 16 bidak, 42 langkah, 11:24",
		)
		const setup = { preset: "wajib-makan", rules: presetRules("wajib-makan", 16) } as const
		expect(matchLine({ setup, game, ...clock })).toBe("Wajib makan, 16 stones, 42 moves, 11:24")
	})

	test("pads the seconds, and leaves the length out when the clocks disagree", () => {
		const view = { setup: defaultSetup, game, startedAt: 0 }
		expect(matchLine({ ...view, serverNow: 65_000 })).toEndWith(", 1:05")
		expect(matchLine({ ...view, startedAt: 10_000, serverNow: 0 })).toBe(
			"Klasik, 16 stones, 42 moves",
		)
	})
})
