import type { ZzfxParams } from "./zzfx"

export type SoundName =
	| "select"
	| "slide"
	| "land"
	| "capture"
	| "invalid"
	| "turn"
	| "tick"
	| "dam"
	| "pop"
	| "king"
	| "win"
	| "lose"
	| "draw"
	| "invite"
	| "click"
	| "tap"
	| "nav"
	| "back"
	| "on"
	| "off"
	| "found"

export type Note = { at: number; params: ZzfxParams }
/** Files in `public/sounds` must be CC0 or CC BY, and listed in CREDITS.md. */
export type SoundDef = { kind: "zzfx"; notes: ReadonlyArray<Note> } | { kind: "file"; url: string }

const zzfx = (...notes: Array<Note>): SoundDef => ({ kind: "zzfx", notes })
const note = (params: ZzfxParams, at = 0): Note => ({ at, params })

// shortcut: tuned by the numbers, not by ear. The Kenney packs could not be downloaded (kenney.nl refused the request),
// so Select, Slide, Land, Capture and Click are ZzFX for now. Replace them with `{ kind: "file" }` when the files arrive.
export const SOUNDS: Readonly<Record<SoundName, SoundDef>> = {
	select: zzfx(note({ volume: 0.5, frequency: 720, wave: 1, sustain: 0.01, release: 0.05 })),
	slide: zzfx(
		note({
			volume: 0.3,
			frequency: 180,
			wave: 4,
			attack: 0.02,
			sustain: 0.05,
			release: 0.12,
			filter: 500,
		}),
	),
	land: zzfx(
		note({ volume: 0.7, frequency: 150, slide: -6, sustain: 0.01, release: 0.1 }),
		note({ volume: 0.25, frequency: 300, wave: 4, release: 0.04, filter: 900 }),
	),
	capture: zzfx(
		note({ volume: 0.8, frequency: 120, slide: -12, wave: 1, sustain: 0.02, release: 0.18 }),
		note({ volume: 0.5, frequency: 400, wave: 4, release: 0.07, filter: 2000 }),
	),
	invalid: zzfx(
		note({ volume: 0.45, frequency: 130, wave: 1, slide: -6, sustain: 0.04, release: 0.14 }),
	),
	turn: zzfx(
		note({
			volume: 0.5,
			frequency: 660,
			sustain: 0.08,
			release: 0.3,
			pitchJump: 330,
			pitchJumpTime: 0.09,
		}),
	),
	tick: zzfx(note({ volume: 0.4, frequency: 1300, wave: 1, sustain: 0.005, release: 0.04 })),
	dam: zzfx(
		note({
			volume: 0.6,
			frequency: 190,
			wave: 2,
			sustain: 0.1,
			release: 0.3,
			slide: 3,
			filter: 1200,
		}),
	),
	pop: zzfx(note({ volume: 0.4, frequency: 520, slide: -25, release: 0.07 })),
	king: zzfx(
		note({ volume: 0.5, frequency: 523, sustain: 0.04, release: 0.2 }),
		note({ volume: 0.5, frequency: 659, sustain: 0.04, release: 0.2 }, 0.09),
		note({ volume: 0.5, frequency: 1047, sustain: 0.08, release: 0.4 }, 0.18),
	),
	win: zzfx(
		note({ volume: 0.5, frequency: 523, wave: 1, sustain: 0.06, release: 0.15 }),
		note({ volume: 0.5, frequency: 659, wave: 1, sustain: 0.06, release: 0.15 }, 0.12),
		note({ volume: 0.5, frequency: 784, wave: 1, sustain: 0.06, release: 0.15 }, 0.24),
		note({ volume: 0.55, frequency: 1047, wave: 1, sustain: 0.2, release: 0.5 }, 0.36),
	),
	lose: zzfx(
		note({ volume: 0.5, frequency: 330, wave: 1, sustain: 0.1, release: 0.2 }),
		note({ volume: 0.5, frequency: 262, wave: 1, sustain: 0.1, release: 0.2 }, 0.2),
		note({ volume: 0.5, frequency: 220, wave: 1, sustain: 0.2, release: 0.5 }, 0.4),
	),
	draw: zzfx(
		note({ volume: 0.45, frequency: 523, wave: 1, sustain: 0.08, release: 0.2 }),
		note({ volume: 0.45, frequency: 392, wave: 1, sustain: 0.12, release: 0.35 }, 0.18),
	),
	invite: zzfx(
		note({ volume: 0.5, frequency: 660, sustain: 0.05, release: 0.25 }),
		note({ volume: 0.5, frequency: 990, sustain: 0.05, release: 0.3 }, 0.14),
	),
	click: zzfx(note({ volume: 0.45, frequency: 1100, sustain: 0.005, release: 0.04 })),
	tap: zzfx(note({ volume: 0.4, frequency: 400, slide: 6, release: 0.09 })),
	nav: zzfx(
		note({ volume: 0.35, frequency: 520, pitchJump: 220, pitchJumpTime: 0.05, release: 0.12 }),
	),
	back: zzfx(
		note({ volume: 0.35, frequency: 700, pitchJump: -220, pitchJumpTime: 0.05, release: 0.12 }),
	),
	on: zzfx(
		note({ volume: 0.4, frequency: 600, wave: 1, sustain: 0.01, release: 0.07 }),
		note({ volume: 0.4, frequency: 900, wave: 1, sustain: 0.02, release: 0.1 }, 0.07),
	),
	off: zzfx(
		note({ volume: 0.3, frequency: 900, wave: 1, sustain: 0.01, release: 0.07 }),
		note({ volume: 0.3, frequency: 600, wave: 1, sustain: 0.02, release: 0.1 }, 0.07),
	),
	found: zzfx(
		note({ volume: 0.5, frequency: 784, wave: 1, sustain: 0.04, release: 0.08 }),
		note({ volume: 0.5, frequency: 784, wave: 1, sustain: 0.04, release: 0.08 }, 0.1),
		note({ volume: 0.5, frequency: 1047, wave: 1, sustain: 0.04, release: 0.1 }, 0.2),
		note({ volume: 0.55, frequency: 1319, wave: 1, sustain: 0.18, release: 0.45 }, 0.3),
		note({ volume: 0.2, frequency: 2637, sustain: 0.1, release: 0.4 }, 0.3),
	),
}
