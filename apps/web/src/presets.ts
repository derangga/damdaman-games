import type { MatchSetup } from "@damdaman/protocol"
import { m } from "./paraglide/messages.js"

/** The three preset names are game terms, the same in both languages, so they are not messages. */
export const PRESET_LABELS: Record<MatchSetup["preset"], () => string> = {
	klasik: () => "Klasik",
	"wajib-makan": () => "Wajib makan",
	"raja-terbang": () => "Raja terbang",
	custom: m.preset_custom,
}

export const PRESET_LINES: Record<Exclude<MatchSetup["preset"], "custom">, () => string> = {
	klasik: m.setup_preset_klasik_line,
	"wajib-makan": m.setup_preset_wajib_makan_line,
	"raja-terbang": m.setup_preset_raja_terbang_line,
}

export const PRESET_ORDER: ReadonlyArray<Exclude<MatchSetup["preset"], "custom">> = [
	"klasik",
	"wajib-makan",
	"raja-terbang",
]
