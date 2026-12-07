import { presetRules } from "@damdaman/engine"
import type { MatchSetup, Mode, PresetName } from "@damdaman/protocol"
import { Atom } from "effect/reactivity"

export type Choice = PresetName | "custom"

/** What the player has picked on the setup screen. The draw field is kept as typed so it can be cleared and typed again. */
export type SetupChoices = {
	mode: Mode
	choice: Choice
	custom: MatchSetup["rules"]
	draw: string
}

const start = presetRules("klasik", 16)

/**
 * Kept in an atom, not in the screen, so a visit to the rules page and back finds the choices as they were.
 * It lives until the page closes: a reload starts from Klasik again.
 */
export const setupAtom = Atom.keepAlive(
	Atom.make<SetupChoices>({
		mode: 16,
		choice: "klasik",
		custom: start,
		draw: String(start.drawAfterQuietMoves),
	}),
)
