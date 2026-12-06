import type { BoardTheme, StoneStyle } from "../renderer"
import { clamp01, easeOut } from "./ease"
import { resolveStyle } from "./style"
import type { ResolvedStyle } from "./style"

export const FADE_MS = 200

/** The board to draw now: `from` fades out under `to`, which is at opacity `t`. `from` is null once the fade is done. */
export type ThemeFade = { from: BoardTheme | null; to: BoardTheme; t: number }

/**
 * What one renderer shows of the player's own choices: the board theme with its crossfade, and the stone style.
 * Each renderer makes its own, so one player's choice cannot reach another's screen. `random` picks Glossy or Paper.
 */
export const createLookState = (random: () => number = Math.random) => {
	let theme: BoardTheme = "toy"
	let from: BoardTheme | null = null
	let startedAt = 0
	let choice: StoneStyle = "glossy"
	let style: ResolvedStyle = "glossy"

	return {
		/** Returns whether the theme changed. `instant` skips the fade: reduced motion, or nothing is drawn yet. */
		setTheme: (next: BoardTheme, now: number, instant: boolean): boolean => {
			if (next === theme) {
				return false
			}
			from = instant ? null : theme
			theme = next
			startedAt = now
			return true
		},
		/** Returns whether the style on screen changed. The same choice again changes nothing, so Random keeps its draw. */
		setStyle: (next: StoneStyle): boolean => {
			if (next === choice) {
				return false
			}
			choice = next
			const before = style
			style = resolveStyle(choice, random)
			return style !== before
		},
		/** A new match: Random picks again, and every other choice stays. Returns whether the style changed. */
		newMatch: (): boolean => {
			const before = style
			style = resolveStyle(choice, random)
			return style !== before
		},
		style: (): ResolvedStyle => style,
		board: (now: number): ThemeFade => {
			const p = clamp01((now - startedAt) / FADE_MS)
			return {
				from: from !== null && p < 1 ? from : null,
				to: theme,
				t: from === null ? 1 : easeOut(p),
			}
		},
		fading: (now: number): boolean => from !== null && now - startedAt < FADE_MS,
	}
}
export type LookState = ReturnType<typeof createLookState>
