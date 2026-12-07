import type { Mode, RulesConfig } from "@damdaman/engine"
import { m } from "./paraglide/messages.js"

/**
 * The values a player can pick for each option, in the order Setup lists them, with the message that names each.
 * Setup draws its selects from these lists and the rules page lists them, so the two cannot differ.
 * A `label` is a message: call it when the text is drawn.
 */
type Choice<V> = { value: V; label: () => string }

export const MODES: ReadonlyArray<{ mode: Mode; line: () => string }> = [
	{ mode: 16, line: m.setup_mode_16_line },
	{ mode: 10, line: m.setup_mode_10_line },
]

export const DAM_PENALTIES: ReadonlyArray<Choice<RulesConfig["damPenalty"]>> = [
	{ value: 0, label: m.setup_dam_off },
	{ value: 1, label: () => m.stones_count({ count: 1 }) },
	{ value: 2, label: () => m.stones_count({ count: 2 }) },
	{ value: 3, label: () => m.stones_count({ count: 3 }) },
]

export const KINGS: ReadonlyArray<Choice<RulesConfig["king"]>> = [
	{ value: "oddSteps", label: m.setup_king_odd_steps },
	{ value: "flying", label: m.setup_king_flying },
	{ value: "none", label: m.setup_king_none },
]

export const PROMOTIONS: ReadonlyArray<Choice<RulesConfig["promotionTarget"]>> = [
	{ value: "apex", label: m.setup_promotion_apex },
	{ value: "farRow", label: m.setup_promotion_far_row },
]

/** The name of `value` among `choices`. */
export const choiceText = <V>(choices: ReadonlyArray<Choice<V>>, value: V) =>
	choices.find((choice) => choice.value === value)?.label() ?? String(value)
