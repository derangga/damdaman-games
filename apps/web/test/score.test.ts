import { describe, expect, test } from "bun:test"
import { BEATS_BY_STEP, LOOP_STEPS, midiOf, SCORE, STEPS_PER_BAR } from "../src/audio/score"

const PENTATONIC = new Set([0, 2, 4, 7, 9])

describe("lobby song score", () => {
	test("note names become MIDI numbers", () => {
		expect(midiOf("A4")).toBe(69)
		expect(midiOf("C5")).toBe(72)
		expect(midiOf("G4")).toBe(67)
	})

	test("every beat sits inside the loop, and the lookup holds them all", () => {
		expect(SCORE.every((beat) => beat.step >= 0 && beat.step < LOOP_STEPS)).toBe(true)
		expect(BEATS_BY_STEP).toHaveLength(LOOP_STEPS)
		expect(BEATS_BY_STEP.flat()).toHaveLength(SCORE.length)
	})

	test("the melody stays on the pentatonic scale, so it fits every chord", () => {
		const bells = SCORE.filter((beat) => beat.voice === "bell")
		expect(bells.length).toBeGreaterThan(30)
		expect(bells.every((beat) => PENTATONIC.has(beat.midi % 12))).toBe(true)
	})

	test("each bar has a pad chord and a bass line", () => {
		for (let bar = 0; bar < LOOP_STEPS / STEPS_PER_BAR; bar++) {
			const inBar = SCORE.filter((beat) => Math.floor(beat.step / STEPS_PER_BAR) === bar)
			expect(inBar.filter((beat) => beat.voice === "pad")).toHaveLength(3)
			expect(inBar.filter((beat) => beat.voice === "bass").length).toBeGreaterThan(3)
		}
	})
})
