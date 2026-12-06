import { SOUNDS } from "./sounds"
import type { Note, SoundDef, SoundName } from "./sounds"
import { ZZFX_RATE, zzfxSamples } from "./zzfx"

/** Where a sound plays. `at` is seconds from now, on the audio clock. */
export type PlayOptions = { pan?: number; rate?: number; at?: number }
export type Play = (name: SoundName, options?: PlayOptions) => void

/** What Settings controls. `effects` and `music` run from 0 to 1. */
export type Levels = { muted: boolean; effects: number; music: number }

export type AudioDeps = {
	makeContext: () => AudioContext
	fetchBytes: (url: string) => Promise<ArrayBuffer>
	/** Whether the page is hidden right now. Without it, the page is visible. */
	isHidden?: () => boolean
	/** The sounds to build. Tests pass their own. */
	sounds?: Readonly<Record<SoundName, SoundDef>>
}

export const DEFAULT_LEVELS: Levels = { muted: false, effects: 0.8, music: 0.4 }

const noop = () => {}

/** Notes mixed into one mono buffer. */
const mixNotes = (audio: AudioContext, notes: ReadonlyArray<Note>) => {
	const parts = notes.map(({ at, params }) => ({
		offset: Math.round(at * ZZFX_RATE),
		samples: zzfxSamples(params),
	}))
	const length = Math.max(1, ...parts.map((part) => part.offset + part.samples.length))
	const buffer = audio.createBuffer(1, length, ZZFX_RATE)
	const channel = buffer.getChannelData(0)
	for (const { offset, samples } of parts) {
		for (const [i, sample] of samples.entries()) {
			channel[offset + i] = (channel[offset + i] ?? 0) + sample
		}
	}
	return buffer
}

/**
 * One audio graph: every source goes through a stereo panner into the effects gain, music goes into the music gain, and
 * both end in the master gain, which is 0 while muted. Everything is a silent no-op until `unlock`, and nothing throws.
 */
export const createAudio = ({
	makeContext,
	fetchBytes,
	isHidden = () => false,
	sounds = SOUNDS,
}: AudioDeps) => {
	let audio: AudioContext | null = null
	let gains: { master: GainNode; effects: GainNode; music: GainNode } | null = null
	let buffers = new Map<string, AudioBuffer>()
	let levels = DEFAULT_LEVELS
	// A page that loads in a background tab starts hidden. Only visibility changes move it after that.
	let hidden = isHidden()

	const apply = () => {
		if (gains) {
			gains.master.gain.value = levels.muted ? 0 : 1
			gains.effects.gain.value = levels.effects
			gains.music.gain.value = levels.music
		}
	}

	/** Decodes a file once, and keeps it only if the context it was made for is still the open one. */
	const loadFile = async (owner: AudioContext, name: string, url: string) => {
		const decoded = await owner.decodeAudioData(await fetchBytes(url))
		if (audio === owner) {
			buffers.set(name, decoded)
		}
	}

	const loadAll = (owner: AudioContext) => {
		for (const [name, def] of Object.entries(sounds)) {
			if (def.kind === "zzfx") {
				buffers.set(name, mixNotes(owner, def.notes))
			} else {
				// A file that fails to load leaves that one sound silent.
				void loadFile(owner, name, def.url).catch(noop)
			}
		}
	}

	return {
		/** Opens the context on the first tap: builds the graph and decodes every sound. Later calls only wake it up. */
		unlock: () => {
			try {
				if (audio) {
					if (!hidden && audio.state === "suspended") {
						void audio.resume().catch(noop)
					}
					return
				}
				const owner = makeContext()
				const master = owner.createGain()
				const effects = owner.createGain()
				const music = owner.createGain()
				effects.connect(master)
				music.connect(master)
				master.connect(owner.destination)
				audio = owner
				gains = { master, effects, music }
				apply()
				loadAll(owner)
				if (!hidden) {
					void owner.resume().catch(noop)
				}
			} catch {
				// No Web Audio here: the game stays silent.
				audio = null
				gains = null
			}
		},
		play: (name: SoundName, { pan = 0, rate = 1, at = 0 }: PlayOptions = {}) => {
			try {
				const buffer = buffers.get(name)
				if (!audio || !gains || !buffer || hidden) {
					return
				}
				const source = audio.createBufferSource()
				source.buffer = buffer
				source.playbackRate.value = rate
				const panner = audio.createStereoPanner()
				panner.pan.value = Math.min(1, Math.max(-1, pan))
				source.connect(panner)
				panner.connect(gains.effects)
				source.start(audio.currentTime + at)
			} catch {
				// A sound that cannot play is not worth a broken move.
			}
		},
		setLevels: (next: Levels) => {
			levels = next
			apply()
		},
		/** The tab is hidden: no sound until it is visible again. */
		suspend: () => {
			hidden = true
			try {
				void audio?.suspend().catch(noop)
			} catch {
				// Nothing to suspend.
			}
		},
		resume: () => {
			hidden = false
			try {
				void audio?.resume().catch(noop)
			} catch {
				// Nothing to resume.
			}
		},
		/** Sign-out: closes the context. The next tap opens a new one. */
		close: () => {
			const closing = audio
			audio = null
			gains = null
			buffers = new Map()
			try {
				void closing?.close().catch(noop)
			} catch {
				// Already closed.
			}
		},
	}
}

const shared = createAudio({
	isHidden: () => globalThis.document?.visibilityState === "hidden",
	makeContext: () => new AudioContext(),
	fetchBytes: async (url) => {
		const response = await fetch(url)
		if (!response.ok) {
			throw new Error(`${url}: ${response.status}`)
		}
		return response.arrayBuffer()
	},
})

export const unlockAudio = shared.unlock
export const playSound = shared.play
export const setAudioLevels = shared.setLevels
export const closeAudio = shared.close

/**
 * Unlocks audio on the first tap or key press anywhere, and keeps it quiet while the tab is hidden. Call it once.
 * Mobile browsers play nothing until a tap, so the context is made inside that tap.
 */
export const installAudioUnlock = (target: Document = document): (() => void) => {
	const onVisibility = () =>
		target.visibilityState === "hidden" ? shared.suspend() : shared.resume()
	target.addEventListener("pointerdown", shared.unlock, { capture: true })
	// A touch tap only counts as a user activation when the finger lifts.
	target.addEventListener("pointerup", shared.unlock, { capture: true })
	target.addEventListener("keydown", shared.unlock, { capture: true })
	target.addEventListener("visibilitychange", onVisibility)
	return () => {
		target.removeEventListener("pointerdown", shared.unlock, { capture: true })
		target.removeEventListener("pointerup", shared.unlock, { capture: true })
		target.removeEventListener("keydown", shared.unlock, { capture: true })
		target.removeEventListener("visibilitychange", onVisibility)
	}
}
