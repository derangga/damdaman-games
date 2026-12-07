import { describe, expect, test } from "bun:test"
import {
	applyTurn,
	customRules,
	initialState,
	legalTurns,
	pointId,
	presetRules,
} from "@damdaman/engine"
import type { GameState, Mode, PresetName, RulesConfig } from "@damdaman/engine"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { FIGURES, optionRows, presetChanges } from "../src/app/rules-content"
import type { Board } from "../src/app/rules-content"
import { RulesPage } from "../src/app/RulesPage"
import { m } from "../src/paraglide/messages.js"
import { PRESET_LABELS, PRESET_LINES, PRESET_ORDER } from "../src/presets"
import { inLocale, LOCALES } from "./locale"

const MODES: ReadonlyArray<Mode> = [16, 10]
const names: ReadonlyArray<PresetName> = ["klasik", "wajib-makan", "raja-terbang"]

/** The options a preset sets away from the defaults of its board, read straight off the engine. */
const changedFields = (name: PresetName, mode: Mode): Array<keyof RulesConfig> => {
	const rules = presetRules(name, mode)
	const base = customRules({ mode })
	const keys: Array<keyof RulesConfig> = []
	for (const key of Object.keys(rules)) {
		if (key in base && key !== "mode") {
			// Object.keys widens to string. A key that is in both configs is a RulesConfig key.
			keys.push(key as keyof RulesConfig)
		}
	}
	return keys.filter((key) => rules[key] !== base[key])
}

const page = (locale: "en" | "id") =>
	inLocale(locale, () => renderToStaticMarkup(createElement(RulesPage))).replaceAll("&#x27;", "'")

describe("the presets on the rules page", () => {
	test("the page lists every preset the engine has", () => {
		expect([...PRESET_ORDER].sort()).toEqual([...names].sort())
	})

	for (const mode of MODES) {
		for (const name of names) {
			test(`${name} on ${mode} stones lists exactly what presetRules changes`, () => {
				const listed: Array<string> = presetChanges(name, mode).map((change) => change.field)
				expect(listed.sort()).toEqual(changedFields(name, mode).sort())
			})
		}
	}

	test("the changes are the ones the page promises", () => {
		expect(changedFields("klasik", 16)).toEqual([])
		expect(changedFields("wajib-makan", 16)).toEqual(["mustCapture"])
		expect(changedFields("raja-terbang", 16).sort()).toEqual(["backwardMove", "king"])
	})

	test("the page shows each preset's name, line and changes in both languages", () => {
		for (const locale of LOCALES) {
			const shown = page(locale)
			for (const name of names) {
				inLocale(locale, () => {
					expect(shown).toContain(PRESET_LABELS[name]())
					expect(shown).toContain(PRESET_LINES[name]())
					for (const change of presetChanges(name, 16)) {
						expect(shown).toContain(change.text)
					}
				})
			}
			expect(shown).toContain(inLocale(locale, m.rules_preset_none))
		}
	})

	test("Raja terbang and Wajib makan read as Setup words", () => {
		inLocale("en", () => {
			expect(presetChanges("wajib-makan", 16).map((c) => c.text)).toEqual([
				`${m.setup_opt_must_capture()}: ${m.rules_on()}`,
			])
			expect(presetChanges("raja-terbang", 16).map((c) => c.text)).toEqual([
				`${m.setup_opt_backward()}: ${m.rules_on()}`,
				`${m.setup_opt_king()}: ${m.setup_king_flying()}`,
			])
		})
	})
})

describe("the defaults the page words rely on", () => {
	test("the how-to steps describe these defaults", () => {
		const rules = customRules()
		expect(rules).toMatchObject({
			mode: 16,
			backwardMove: false,
			mustCapture: false,
			mustContinueJump: true,
			damPenalty: 3,
			king: "oddSteps",
			promotionTarget: "apex",
		})
		expect(customRules({ mode: 10 }).promotionTarget).toBe("farRow")
		expect(customRules({ mode: 16, promotionTarget: "farRow" }).promotionTarget).toBe("farRow")
		for (const mode of MODES) {
			expect(presetRules("klasik", mode)).toEqual(customRules({ mode }))
		}
	})
})

describe("the options on the rules page", () => {
	test("every option label and value is a message Setup shows, in both languages", () => {
		for (const locale of LOCALES) {
			const shown = page(locale)
			inLocale(locale, () => {
				for (const text of [
					m.setup_stones_legend(),
					m.setup_opt_backward(),
					m.setup_opt_must_capture(),
					m.setup_opt_must_jump(),
					m.setup_opt_dam_penalty(),
					m.setup_dam_off(),
					m.setup_opt_king(),
					m.setup_king_odd_steps(),
					m.setup_king_flying(),
					m.setup_king_none(),
					m.setup_opt_promotion(),
					m.setup_promotion_apex(),
					m.setup_promotion_far_row(),
					m.setup_opt_draw_after(),
					m.setup_mode_16_line(),
					m.setup_mode_10_line(),
				]) {
					expect(shown).toContain(text)
				}
			})
		}
	})

	test("the defaults come from customRules", () => {
		inLocale("en", () => {
			const fallbacks = Object.fromEntries(optionRows().map((row) => [row.label, row.fallback]))
			expect(fallbacks[m.setup_opt_draw_after()]).toBe(String(customRules().drawAfterQuietMoves))
			expect(fallbacks[m.setup_opt_dam_penalty()]).toBe(m.stones_count({ count: 3 }))
			expect(fallbacks[m.setup_opt_king()]).toBe(m.setup_king_odd_steps())
			expect(fallbacks[m.setup_opt_must_capture()]).toBe(m.rules_off())
			expect(fallbacks[m.setup_stones_legend()]).toBe(m.stones_count({ count: 16 }))
		})
	})
})

/** A position of a figure's board, white (B) to move. */
const stateOf = (board: Board): GameState => {
	if (board.stones === true) {
		throw new Error("The start position has no custom stones")
	}
	return {
		...initialState(customRules({ mode: board.mode }), "B"),
		board: new Map(
			board.stones.map(({ point, seat, king }) => [point, { seat, king: king === true }]),
		),
	}
}
const only = (figure: { boards: ReadonlyArray<Board> }) => {
	const board = figure.boards[0]
	if (!board?.path) {
		throw new Error("The figure has no path")
	}
	return { state: stateOf(board), path: board.path }
}
const play = (state: GameState, path: ReadonlyArray<ReturnType<typeof pointId>>) => {
	const result = applyTurn(state, { seat: "B", path })
	if (!result.ok) {
		throw new Error(`Not a legal turn: ${result.error.reason}`)
	}
	return result.value
}

describe("the pictures on the rules page are legal in the engine", () => {
	test("the start position fills 16 and 10 stones a side", () => {
		for (const board of FIGURES.start.boards) {
			const state = initialState(customRules({ mode: board.mode }), "A")
			expect([...state.board.values()].filter((s) => s.seat === "B")).toHaveLength(board.mode)
		}
	})

	test("the step moves one stone and takes nothing", () => {
		const { state, path } = only(FIGURES.step)
		expect(play(state, path).captured).toEqual([])
		expect(path).toHaveLength(2)
	})

	test("the capture jumps one stone", () => {
		const { state, path } = only(FIGURES.capture)
		expect(play(state, path).captured).toEqual([pointId(2, 4)])
	})

	test("the chain jump takes two stones in one turn", () => {
		const { state, path } = only(FIGURES.multi)
		expect(path).toHaveLength(3)
		expect(play(state, path).captured).toEqual([pointId(2, 5), pointId(3, 3)])
	})

	test("the DAM picture shows the move white plays when it could have captured", () => {
		const { state, path } = only(FIGURES.dam)
		const skipped = [pointId(2, 5), pointId(2, 3)]
		expect(legalTurns(state).some((turn) => turn.path.join() === skipped.join())).toBe(true)
		const missed = play(state, path)
		expect(missed.missedCapture).toBe(true)
		expect(missed.state.pendingDam).toEqual({ against: "B", count: customRules().damPenalty })
	})

	test("the king slides three points, and a stone that reaches the tip becomes one", () => {
		const { state, path } = only(FIGURES.king)
		expect(state.board.get(path[0] ?? pointId(0, 0))?.king).toBe(true)
		expect(path).toHaveLength(2)
		expect(play(state, path).captured).toEqual([])
		const tip = { ...state, board: new Map([[pointId(2, 1), { seat: "B" as const, king: false }]]) }
		expect(play(tip, [pointId(2, 1), pointId(2, 0)]).promoted).toBe(true)
	})
})
