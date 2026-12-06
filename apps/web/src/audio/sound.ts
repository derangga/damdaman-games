import { Atom } from "effect/reactivity"

const MUTED_KEY = "damdaman:muted"

const readMuted = (): boolean => {
	try {
		return localStorage.getItem(MUTED_KEY) === "true"
	} catch {
		return false
	}
}

/** "Mute everything" from Settings, kept in localStorage. Off by default. */
export const mutedAtom = Atom.keepAlive(
	Atom.writable(readMuted, (ctx, muted: boolean) => {
		try {
			localStorage.setItem(MUTED_KEY, String(muted))
		} catch {
			// Private mode can refuse storage. The choice then lasts until the page closes.
		}
		ctx.setSelf(muted)
	}),
)

let context: AudioContext | null = null

/** Two short notes, a rising fifth. */
const chime = () => {
	context ??= new AudioContext()
	const audio = context
	void audio.resume()
	const start = audio.currentTime
	for (const [i, hz] of [660, 990].entries()) {
		const at = start + i * 0.14
		const osc = audio.createOscillator()
		const gain = audio.createGain()
		osc.frequency.value = hz
		gain.gain.setValueAtTime(0.0001, at)
		gain.gain.exponentialRampToValueAtTime(0.2, at + 0.02)
		gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3)
		osc.connect(gain).connect(audio.destination)
		osc.start(at)
		osc.stop(at + 0.32)
	}
}

/**
 * The invite chime, unless muted. Pass `registry.get(mutedAtom)` as `muted`: the atom still holds the switch when storage
 * refuses the write. Without it the persisted flag decides. Never throws: no AudioContext, or a browser that blocks sound
 * before a tap, does nothing.
 */
// shortcut: plain Web Audio chime, replace with the ZzFX invite sound in Phase 6
export const playInviteSound = (muted: boolean = readMuted()): void => {
	if (muted) {
		return
	}
	try {
		chime()
	} catch {
		// Nothing to do: the invite is also on screen.
	}
}
