import { Mode, PresetName } from "@damdaman/protocol"
import { Schema } from "effect"
import type { Option } from "effect"

const MmParts = Schema.Struct({ mode: Mode, preset: PresetName })
export type MmParts = typeof MmParts.Type

/** `mm:{mode}:{preset}`: the name of one Matchmaker. The pattern lists the protocol's modes and presets, so a new one is one edit there. */
export const MmKey = Schema.String.check(
	Schema.isPattern(
		new RegExp(`^mm:(${Mode.literals.join("|")}):(${PresetName.literals.join("|")})$`),
	),
).pipe(Schema.brand("MmKey"))
export type MmKey = typeof MmKey.Type

export const mmKey = ({ mode, preset }: MmParts) => MmKey.make(`mm:${mode}:${preset}`)

/** The mode and preset a key names. */
export const parseMmKey = (key: MmKey): Option.Option<MmParts> => {
	const [, mode, preset] = key.split(":")
	return Schema.decodeUnknownOption(MmParts)({ mode: Number(mode), preset })
}
