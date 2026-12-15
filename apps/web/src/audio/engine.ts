import { SOUNDS } from "./sounds"
import type { Note, SoundDef, SoundName } from "./sounds"
import { ZZFX_RATE, zzfxSamples } from "./zzfx"

export type PlayOptions = { pan?: number; rate?: number; at?: number }
export type Play = (name: SoundName, options?: PlayOptions) => void

export type Levels = { muted: boolean; effects: number; music: number }

export type AudioDeps = {
	makeContext: () => AudioContext
	fetchBytes: (url: string) => Promise<ArrayBuffer>
	isHidden?: () => boolean
	sounds?: Readonly<Record<SoundName, SoundDef>>
}

export const DEFAULT_LEVELS: Levels = { muted: false, effects: 0.8, music: 0.4 }

const noop = () => {}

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
	// A page can load in a background tab, and no event says so.
	let hidden = isHidden()

	const apply = () => {
		if (gains) {
			gains.master.gain.value = levels.muted ? 0 : 1
			gains.effects.gain.value = levels.effects
			gains.music.gain.value = levels.music
		}
	}

	/** Sign-out can close the context mid-decode, so a late buffer is dropped. */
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
				void loadFile(owner, name, def.url).catch(noop)
			}
		}
	}

	return {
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
		output: () => (audio && gains ? { audio, music: gains.music } : null),
		setLevels: (next: Levels) => {
			levels = next
			apply()
		},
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
export const audioOutput = shared.output

/** Mobile browsers play nothing until a tap, so the context is made inside the first one. Call it once. */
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
