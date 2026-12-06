import { describe, expect, test } from "bun:test"
import { initialState, presetRules } from "@damdaman/engine"
import { defaultSetup } from "../src/match/local-source"
import { matchLine } from "../src/app/result-line"

describe("match line", () => {
	test("names the real preset, the stones and the moves", () => {
		const game = { ...initialState(presetRules("klasik", 16), "A"), ply: 42 }
		expect(matchLine({ setup: defaultSetup, game })).toBe("Klasik · 16 stones · 42 moves")
		const setup = { preset: "wajib-makan", rules: presetRules("wajib-makan", 16) } as const
		expect(matchLine({ setup, game })).toBe("Wajib makan · 16 stones · 42 moves")
	})
})
