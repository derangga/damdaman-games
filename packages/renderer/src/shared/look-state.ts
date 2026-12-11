import type { BoardTheme, StoneStyle } from "../renderer"
import { clamp01, easeOut } from "./ease"
import { resolveStyle } from "./style"
import type { ResolvedStyle } from "./style"

export const FADE_MS = 200

export type ThemeFade = { from: BoardTheme | null; to: BoardTheme; t: number }

/** Each renderer makes its own, so one player's choice cannot reach another's screen. */
export const createLookState = (random: () => number = Math.random) => {
	let theme: BoardTheme = "toy"
	let from: BoardTheme | null = null
	let startedAt = 0
	let choice: StoneStyle = "glossy"
	let style: ResolvedStyle = "glossy"

	return {
		setTheme: (next: BoardTheme, now: number, instant: boolean): boolean => {
			if (next === theme) {
				return false
			}
			from = instant ? null : theme
			theme = next
			startedAt = now
			return true
		},
		/** The same choice again changes nothing, so Random keeps its draw. */
		setStyle: (next: StoneStyle): boolean => {
			if (next === choice) {
				return false
			}
			choice = next
			const before = style
			style = resolveStyle(choice, random)
			return style !== before
		},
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
