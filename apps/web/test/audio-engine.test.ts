import { describe, expect, test } from "bun:test"
import { createAudio } from "../src/audio/engine"
import { SOUNDS } from "../src/audio/sounds"
import type { SoundDef, SoundName } from "../src/audio/sounds"
import { zzfxSamples } from "../src/audio/zzfx"
import { fakeAudio } from "./fake-audio"

const open = (sounds?: Readonly<Record<SoundName, SoundDef>>) => {
	const fake = fakeAudio()
	const fetched: Array<string> = []
	const audio = createAudio({
		makeContext: () => fake.context as never,
		fetchBytes: (url) => {
			fetched.push(url)
			return Promise.resolve(new ArrayBuffer(8))
		},
		sounds,
	})
	return { fake, fetched, audio }
}

describe("audio engine", () => {
	test("playing before unlock, or with no AudioContext, is silent and never throws", () => {
		const { fake, audio } = open()
		expect(() => audio.play("select")).not.toThrow()
		const broken = createAudio({
			makeContext: () => {
				throw new Error("no AudioContext")
			},
			fetchBytes: () => Promise.reject(new Error("offline")),
		})
		expect(() => broken.unlock()).not.toThrow()
		expect(() => broken.play("select")).not.toThrow()
		expect(fake.started).toEqual([])
	})

	test("unlock builds the graph once and decodes every sound once", () => {
		const { fake, audio } = open()
		audio.unlock()
		audio.unlock()
		expect(fake.gains).toHaveLength(3) // master, effects, music
		expect(fake.calls.filter((call) => call === "resume").length).toBeGreaterThan(0)
		audio.play("click")
		expect(fake.started).toHaveLength(1)
	})

	test("play puts the sound at its pan, rate and offset on the audio clock", () => {
		const { fake, audio } = open()
		audio.unlock()
		fake.setTime(20)
		audio.play("capture", { pan: -0.5, rate: 1.06, at: 0.13 })
		audio.play("land", { pan: 5 })
		expect(fake.started.map(({ rate, pan, when }) => [rate, pan, when])).toEqual([
			[1.06, -0.5, 20.13],
			[1, 1, 20],
		])
	})

	test("the gains follow the levels, and mute silences the master gain", () => {
		const { fake, audio } = open()
		audio.setLevels({ muted: false, effects: 0.3, music: 0.2 }) // before unlock: held
		audio.unlock()
		const [master, effects, music] = fake.gains
		expect([effects?.gain.value, music?.gain.value, master?.gain.value]).toEqual([0.3, 0.2, 1])
		audio.setLevels({ muted: true, effects: 0.3, music: 0.2 })
		expect(master?.gain.value).toBe(0)
		audio.setLevels({ muted: false, effects: 1, music: 0 })
		expect([effects?.gain.value, music?.gain.value, master?.gain.value]).toEqual([1, 0, 1])
	})

	test("a hidden tab suspends the context and plays nothing until it is visible again", () => {
		const { fake, audio } = open()
		audio.unlock()
		audio.suspend()
		audio.play("select")
		expect(fake.started).toEqual([])
		expect(fake.calls).toContain("suspend")
		audio.resume()
		audio.play("select")
		expect(fake.started).toHaveLength(1)
	})

	test("a page that loads hidden stays silent until it is visible, and close does not change that", () => {
		const fake = fakeAudio()
		let hidden = true
		const audio = createAudio({
			makeContext: () => fake.context as never,
			fetchBytes: () => Promise.resolve(new ArrayBuffer(8)),
			isHidden: () => hidden,
		})
		audio.unlock()
		audio.play("select")
		audio.close()
		audio.unlock()
		audio.play("select")
		expect(fake.started).toEqual([])
		hidden = false
		audio.resume()
		audio.play("select")
		expect(fake.started).toHaveLength(1)
	})

	test("close ends the context, and sounds are silent until the next unlock", () => {
		const { fake, audio } = open()
		audio.unlock()
		audio.close()
		audio.play("select")
		expect(fake.calls).toContain("close")
		expect(fake.started).toEqual([])
		audio.unlock()
		audio.play("select")
		expect(fake.started).toHaveLength(1)
	})

	test("a sound file is fetched and decoded once at unlock, and plays when it is ready", async () => {
		const sounds = { ...SOUNDS, select: { kind: "file", url: "/sounds/select.ogg" } } as const
		const { fake, fetched, audio } = open(sounds)
		audio.unlock()
		audio.play("select")
		expect(fake.started).toEqual([]) // still decoding
		await Promise.resolve()
		await Promise.resolve()
		await Promise.resolve()
		audio.play("select")
		expect(fetched).toEqual(["/sounds/select.ogg"])
		expect(fake.started).toHaveLength(1)
	})
})

describe("zzfx", () => {
	test("makes samples of the length the envelope asks for, within -1 and 1", () => {
		const samples = zzfxSamples({ frequency: 440, sustain: 0.1, release: 0.1 })
		expect(samples.length).toBeGreaterThan(8000)
		expect(samples.some((sample) => sample !== 0)).toBe(true)
		expect(samples.every((sample) => Math.abs(sample) <= 1)).toBe(true)
	})

	test("every sound in the table makes sound", () => {
		for (const def of Object.values(SOUNDS)) {
			if (def.kind === "zzfx") {
				for (const { params } of def.notes) {
					const samples = zzfxSamples(params)
					expect(samples.some((sample) => sample !== 0 && Number.isFinite(sample))).toBe(true)
					expect(samples.every(Number.isFinite)).toBe(true)
				}
			}
		}
	})
})
