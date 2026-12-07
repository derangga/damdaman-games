import type { MatchSetup } from "@damdaman/protocol"
import { m } from "./paraglide/messages.js"

/**
 * What a preset is called. The three names are game terms and read the same in both languages, so they are literals.
 * "Custom" is not a game term, so it is a message. Each entry is a function: call it when the name is drawn.
 */
export const PRESET_LABELS: Record<MatchSetup["preset"], () => string> = {
	klasik: () => "Klasik",
	"wajib-makan": () => "Wajib makan",
	"raja-terbang": () => "Raja terbang",
	custom: m.preset_custom,
}

/** The line under a preset's name. Setup and the rules page both read it, so the two cannot say different things. */
export const PRESET_LINES: Record<Exclude<MatchSetup["preset"], "custom">, () => string> = {
	klasik: m.setup_preset_klasik_line,
	"wajib-makan": m.setup_preset_wajib_makan_line,
	"raja-terbang": m.setup_preset_raja_terbang_line,
}

/** The named presets in the order Setup and the rules page list them. */
export const PRESET_ORDER: ReadonlyArray<Exclude<MatchSetup["preset"], "custom">> = [
	"klasik",
	"wajib-makan",
	"raja-terbang",
]
