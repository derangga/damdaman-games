import type { StoneStyle } from "../renderer"

/** What is drawn: Random has been settled to one of the two. */
export type ResolvedStyle = "glossy" | "paper"

/**
 * How the two styles differ, from docs/design/visual-direction/Stones.dc.html. Glossy has a soft shadow in a darker
 * shade of the stone, 0.2 radii below it, and a highlight. Paper has a navy cut-out shadow, 0.18 radii down and right,
 * and a flat face with a white seam on the opponent's stone. The crown is the same in both.
 */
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

/** Random picks Glossy or Paper from `random`, so a test can fix it. Call it once per match. */
export const resolveStyle = (style: StoneStyle, random: () => number): ResolvedStyle => {
	if (style !== "random") {
		return style
	}
	return random() < 0.5 ? "glossy" : "paper"
}
