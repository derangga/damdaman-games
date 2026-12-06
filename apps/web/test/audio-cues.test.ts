import { describe, expect, test } from "bun:test"
import { cuesForStep, playCues } from "../src/audio/match-sounds"
import type { Cue } from "../src/audio/match-sounds"
import { panOf } from "../src/audio/pan"
import { semitones, vary } from "../src/audio/pitch"
import type { AnimStep } from "../src/match/types"

const turn = (path: Array<string>, captured: Array<string> = [], promoted = false): AnimStep => ({
	kind: "turn",
	seat: "A",
	// The ids are plain strings in a test, as they are in the renderer's plan.
	path: path as never,
	captured: captured as never,
	promoted,
})
const stage = { reduced: false, mode: 10, bottom: "B" } as const
const names = (cues: ReadonlyArray<Cue>) => cues.map((cue) => cue.name)

describe("semitones and variation", () => {
	test("each semitone is x 1.06, and the climb stops at an octave", () => {
		expect(semitones(0)).toBe(1)
		expect(semitones(1)).toBeCloseTo(1.06)
		expect(semitones(3)).toBeCloseTo(1.06 ** 3)
		expect(semitones(40)).toBe(semitones(12))
		expect(semitones(-2)).toBe(1)
	})

	test("variation stays within 5% of the rate", () => {
		expect(vary(1, 0.5)).toBe(1)
		expect(vary(1, 0)).toBeCloseTo(0.95)
		expect(vary(2, 1)).toBeCloseTo(2.1)
	})
})

describe("pan", () => {
	test("a point pans by its x on the board, as the player sees it", () => {
		// The 10-stone board runs from x 0 to 4. Seat B at the bottom does not turn the board.
		expect(panOf(10, "B", "0,2")).toBe(-1)
		expect(panOf(10, "B", "2,4")).toBe(0)
		expect(panOf(10, "B", "4,6")).toBe(1)
		expect(panOf(10, "B", "1,3")).toBe(-0.5)
	})

	test("seat A at the bottom turns the board, so left and right swap", () => {
		expect(panOf(10, "A", "0,2")).toBe(1)
		expect(panOf(10, "A", "4,6")).toBe(-1)
	})

	test("two points pan by their middle", () => {
		expect(panOf(10, "B", "0,2", "2,4")).toBe(-0.5)
	})
})

describe("cuesForStep", () => {
	test("a slide plays Slide at its start and Land when the stone settles", () => {
		const cues = cuesForStep(turn(["0,2", "1,3"]), stage)
		expect(cues.map(({ name, at }) => [name, at])).toEqual([
			["slide", 0],
			["land", 200],
		])
		expect(cues[0]?.pan).toBe(-1)
		expect(cues[1]?.pan).toBe(-0.5)
	})

	test("a capture plays Capture at the halfway point of the hop, then Land, and no Slide", () => {
		const cues = cuesForStep(turn(["0,2", "2,4"], ["1,3"]), stage)
		expect(cues.map(({ name, at, rate }) => [name, at, rate])).toEqual([
			["capture", 130, 1],
			["land", 260, 1],
		])
		expect(cues[0]?.pan).toBe(-0.5)
		expect(cues[0]?.vary).toBe(false)
	})

	test("each jump of a chain plays one semitone higher, with the 60 ms pause between", () => {
		const cues = cuesForStep(turn(["0,2", "2,4", "4,6"], ["1,3", "3,5"]), stage)
		expect(cues.map(({ name, at }) => [name, at])).toEqual([
			["capture", 130],
			["capture", 450],
			["land", 580],
		])
		expect(cues[0]?.rate).toBe(1)
		expect(cues[1]?.rate).toBeCloseTo(1.06)
	})

	test("three jumps climb 1, 1.06 and 1.06 squared", () => {
		const cues = cuesForStep(turn(["0,2", "2,2", "2,4", "4,4"], ["1,2", "2,3", "3,4"]), stage)
		const rates = cues.filter((cue) => cue.name === "capture").map((cue) => cue.rate)
		expect(rates[0]).toBe(1)
		expect(rates[1]).toBeCloseTo(1.06)
		expect(rates[2]).toBeCloseTo(1.06 ** 2)
	})

	test("a promotion plays King after the land", () => {
		const cues = cuesForStep(turn(["0,2", "2,4"], ["1,3"], true), stage)
		expect(cues.map(({ name, at }) => [name, at])).toEqual([
			["capture", 130],
			["land", 260],
			["king", 360],
		])
	})

	test("a DAM claim plays DAM, then a Pop for each removed stone, apart from each other", () => {
		const cues = cuesForStep(
			{ kind: "dam", seat: "A", points: ["1,3", "3,5", "2,4"] as never },
			stage,
		)
		expect(cues.map(({ name, at }) => [name, at])).toEqual([
			["dam", 0],
			["pop", 60],
			["pop", 120],
			["pop", 180],
		])
		expect(cues.map((cue) => cue.pan)).toEqual([0, -0.5, 0.5, 0])
	})

	test("with reduced motion the sounds stay: a jumping fade is a capture, any other fade a slide", () => {
		const reduced = { ...stage, reduced: true }
		const slide = cuesForStep(turn(["0,2", "1,3"]), reduced)
		expect(slide.map(({ name, at }) => [name, at])).toEqual([
			["slide", 0],
			["land", 120],
		])
		const chain = cuesForStep(turn(["0,2", "2,4", "4,6"], ["1,3", "3,5"], true), reduced)
		expect(chain.map(({ name, at }) => [name, at])).toEqual([
			["capture", 60],
			["capture", 180],
			["land", 240],
			["king", 360],
		])
		expect(chain[1]?.rate).toBeCloseTo(1.06)
		expect(
			names(cuesForStep({ kind: "dam", seat: "A", points: ["1,3"] as never }, reduced)),
		).toEqual(["dam", "pop"])
	})
})

describe("playCues", () => {
	test("plays each cue on the audio clock, and varies the pitch of every cue except a capture", () => {
		const played: Array<[string, number, number, number]> = []
		const cues = cuesForStep(turn(["0,2", "2,4"], ["1,3"]), stage)
		playCues(
			cues,
			(name, { rate = 0, at = 0, pan = 0 } = {}) => played.push([name, rate, at, pan]),
			() => 1,
		)
		expect(played).toEqual([
			["capture", 1, 0.13, -0.5],
			["land", 1.05, 0.26, 0],
		])
	})
})
