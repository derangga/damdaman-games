import { Atom } from "effect/reactivity"
import { DEFAULT_LEVELS, playSound } from "./engine"

const MUTED_KEY = "damdaman:muted"
const EFFECTS_KEY = "damdaman:effects-volume"
const MUSIC_KEY = "damdaman:music-volume"

const readItem = (key: string): string | null => {
	try {
		return localStorage.getItem(key)
	} catch {
		return null
	}
}

const readMuted = (): boolean => readItem(MUTED_KEY) === "true"

const readVolume = (key: string, fallback: number): number => {
	const raw = readItem(key)
	const value = raw === null ? Number.NaN : Number(raw)
	return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback
}

/** An atom kept in localStorage. A browser that refuses storage keeps the choice until the page closes. */
const stored = <A>(key: string, read: () => A) =>
	Atom.keepAlive(
		Atom.writable(read, (ctx, value: A) => {
			try {
				localStorage.setItem(key, String(value))
			} catch {
				// Private mode can refuse storage. The choice then lasts until the page closes.
			}
			ctx.setSelf(value)
		}),
	)

/** "Mute everything" from Settings, kept in localStorage. Off by default. */
export const mutedAtom = stored(MUTED_KEY, readMuted)
/** Sound effects volume, 0 to 1, default 0.8. */
export const effectsVolumeAtom = stored(EFFECTS_KEY, () =>
	readVolume(EFFECTS_KEY, DEFAULT_LEVELS.effects),
)
/** Music volume, 0 to 1, default 0.4. No music plays yet: this only sets the music gain. */
export const musicVolumeAtom = stored(MUSIC_KEY, () => readVolume(MUSIC_KEY, DEFAULT_LEVELS.music))

/**
 * The invite sound, unless muted. Pass `registry.get(mutedAtom)` as `muted`: the atom still holds the switch when storage
 * refuses the write. Without it the persisted flag decides. Never throws: no AudioContext, or a browser that blocks sound
 * before a tap, does nothing.
 */
export const playInviteSound = (muted: boolean = readMuted()): void => {
	if (!muted) {
		playSound("invite")
	}
}
