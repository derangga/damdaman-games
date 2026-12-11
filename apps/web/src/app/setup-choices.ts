import { presetRules } from "@damdaman/engine"
import type { MatchSetup, Mode, PresetName } from "@damdaman/protocol"
import { Atom } from "effect/reactivity"

export type Choice = PresetName | "custom"

/** The draw field is kept as typed, so it can be cleared and typed again. */
export type SetupChoices = {
	mode: Mode
	choice: Choice
	custom: MatchSetup["rules"]
	draw: string
}

const start = presetRules("klasik", 16)

/** An atom, so the choices survive a visit to the rules page and back. */
export const setupAtom = Atom.keepAlive(
	Atom.make<SetupChoices>({
		mode: 16,
		choice: "klasik",
		custom: start,
		draw: String(start.drawAfterQuietMoves),
	}),
)
