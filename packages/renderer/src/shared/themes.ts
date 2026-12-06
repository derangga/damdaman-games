import type { BoardTheme } from "../renderer"

// Every size is in grid steps, so a theme looks the same on both boards. Colours and textures are measured from
// docs/design/visual-direction (Main, Theme-kite, -cement, -teak, -sand, -terrazzo), whose frame is 72 px a step.

/** A second stroke next to a line: the lit lower edge of a groove, or a highlight on brass. */
export type LineLight = { color: string; width: number; dx: number; dy: number; over: boolean }
export type Texture =
	| { kind: "none" }
	| { kind: "wood"; color: string; alpha: number }
	| { kind: "chips"; colors: ReadonlyArray<string> }
	| { kind: "pebbles"; color: string; alpha: number }

export type ThemeSpec = {
	label: string
	frame: string
	/** The frame's drop edge: a copy of the frame shifted by (dx, dy). */
	edge: { color: string; alpha: number; dx: number; dy: number }
	/** The two gunungan triangles of the 37-point board. `null` draws none. */
	triangle: {
		theirs: string
		yours: string
		/** A stroke around each, in the same size units. */
		outline: { color: string; width: number } | null
	} | null
	/** The square between the triangles, when it differs from the frame. */
	field: string | null
	/** Film grain over the board, 0 to 1. */
	grain: number
	texture: Texture
	line: {
		color: string
		width: number
		alpha: number
		light: LineLight | null
		/** Chalk: how far a line may wander sideways. 0 draws it straight. */
		wobble: number
	}
	dot: { color: string; r: number }
}

const NONE: Texture = { kind: "none" }
const SHADE = { color: "#000000", alpha: 0.28, dx: 0, dy: 0.14 }
const STRAIGHT = { alpha: 1, light: null, wobble: 0 }

export const THEMES: Record<BoardTheme, ThemeSpec> = {
	toy: {
		label: "Toy board",
		frame: "#FFE2A8",
		edge: { color: "#C9861F", alpha: 1, dx: 0, dy: 0.17 },
		triangle: { theirs: "#FFD27A", yours: "#FFD27A", outline: { color: "#FFD27A", width: 0.5 } },
		field: null,
		grain: 0,
		texture: NONE,
		line: { color: "#E39A2C", width: 0.11, ...STRAIGHT },
		dot: { color: "#B8700E", r: 0.11 },
	},
	kite: {
		label: "Kite paper",
		frame: "#FFF3DC",
		edge: { color: "#0B2E66", alpha: 0.45, dx: 0.1, dy: 0.1 },
		triangle: { theirs: "#FFD60A", yours: "#2BB673", outline: null },
		field: "#FFE9C2",
		grain: 0.45,
		texture: NONE,
		line: { color: "#0B2E66", width: 0.05, ...STRAIGHT },
		dot: { color: "#0B2E66", r: 0.065 },
	},
	cement: {
		label: "Cement and chalk",
		frame: "#9C978C",
		edge: SHADE,
		triangle: { theirs: "#8F8A80", yours: "#8F8A80", outline: null },
		field: null,
		grain: 0.7,
		texture: NONE,
		line: { color: "#F4F0E6", width: 0.07, alpha: 0.92, light: null, wobble: 0.025 },
		dot: { color: "#F4F0E6", r: 0.06 },
	},
	teak: {
		label: "Carved teak",
		frame: "#8A5A34",
		edge: SHADE,
		triangle: { theirs: "#9C6A40", yours: "#9C6A40", outline: { color: "#4A2C16", width: 0.042 } },
		field: null,
		grain: 0,
		texture: { kind: "wood", color: "#5E3A1E", alpha: 0.35 },
		line: {
			color: "#3E2412",
			width: 0.08,
			...STRAIGHT,
			light: { color: "#E9C58F", width: 0.04, dx: 0, dy: 0.028, over: false },
		},
		dot: { color: "#3E2412", r: 0.08 },
	},
	sand: {
		label: "Dry sand",
		frame: "#E3C98F",
		edge: SHADE,
		triangle: null,
		field: null,
		grain: 0.9,
		texture: { kind: "pebbles", color: "#A99878", alpha: 0.7 },
		line: {
			color: "#B08E52",
			width: 0.09,
			...STRAIGHT,
			light: { color: "#F6E2B4", width: 0.05, dx: 0, dy: 0.035, over: false },
		},
		dot: { color: "#B08E52", r: 0.08 },
	},
	terrazzo: {
		label: "Retro terrazzo",
		frame: "#EDE3D3",
		edge: SHADE,
		triangle: null,
		field: null,
		grain: 0,
		texture: { kind: "chips", colors: ["#3D8B7D", "#F2CC8F", "#E07A5F", "#81B29A", "#3D405B"] },
		line: {
			color: "#8A6424",
			width: 0.09,
			...STRAIGHT,
			light: { color: "#E9C77B", width: 0.03, dx: -0.014, dy: -0.014, over: true },
		},
		dot: { color: "#8A6424", r: 0.08 },
	},
}

/** The themes in the order a picker lists them. */
export const THEME_IDS = [
	"toy",
	"kite",
	"cement",
	"teak",
	"sand",
	"terrazzo",
] as const satisfies ReadonlyArray<BoardTheme>
