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
