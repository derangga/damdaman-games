import type { StoneStyle } from "../renderer"

export type ResolvedStyle = "glossy" | "paper"

type StyleLook = {
	shadow: { you: string; opponent: string }
	offset: { x: number; y: number }
	ring: string
	ringWidth: number
	ringRadius: number
}
export const STONE_STYLES = {
	glossy: {
		shadow: { you: "#B9C6DC", opponent: "#9E2414" },
		offset: { x: 0, y: 0.2 },
		ring: "#1D3E8A",
		ringWidth: 0.24,
		ringRadius: 0.88,
	},
	paper: {
		shadow: { you: "#0B2E66", opponent: "#0B2E66" },
		offset: { x: 0.18, y: 0.18 },
		ring: "#0B2E66",
		ringWidth: 0.2,
		ringRadius: 0.9,
	},
} as const satisfies Record<ResolvedStyle, StyleLook>

/** Call once per match: Random draws again on every call. */
export const resolveStyle = (style: StoneStyle, random: () => number): ResolvedStyle => {
	if (style !== "random") {
		return style
	}
	return random() < 0.5 ? "glossy" : "paper"
}
