export const BPM = 96
export const STEPS_PER_BAR = 16
export const BARS = 8
export const LOOP_STEPS = BARS * STEPS_PER_BAR
export const STEP_SECONDS = 60 / BPM / 4

export type Voice = "bell" | "bass" | "pad" | "kick" | "hat" | "tok"
export type Beat = { step: number; voice: Voice; midi: number; steps: number; vel: number }

const SEMITONES = [9, 11, 0, 2, 4, 5, 7]

/** "A4" is MIDI 69. */
export const midiOf = (name: string): number => {
	const [letter = "C", octave = "4"] = name
	return 12 * (Number(octave) + 1) + (SEMITONES["ABCDEFG".indexOf(letter)] ?? 0)
}

// Am, F, C, G twice over. The melody sticks to C D E G A, so it fits every chord.
const CHORDS = [
	{ root: 45, triad: [57, 60, 64] },
	{ root: 41, triad: [53, 57, 60] },
	{ root: 48, triad: [60, 64, 67] },
	{ root: 43, triad: [55, 59, 62] },
] as const

/** One bar of eight eighth notes each. A dot is a rest. */
const MELODY = [
	"A4 . C5 . E5 . D5 C5",
	"A4 . C5 . D5 . C5 A4",
	"E5 . G5 . E5 D5 C5 .",
	"D5 . G4 . A4 . D5 .",
	"E5 . A5 . G5 . E5 D5",
	"C5 . D5 . E5 . D5 C5",
	"G5 . E5 . G5 A5 G5 E5",
	"E5 . D5 . G4 . . .",
]

const BASS = [
	[0, 0, 1],
	[3, 0, 0.8],
	[6, 12, 0.7],
	[8, 0, 1],
	[11, 7, 0.8],
	[14, 12, 0.7],
] as const

const build = (): Array<Beat> => {
	const beats: Array<Beat> = []
	for (let bar = 0; bar < BARS; bar++) {
		const at = bar * STEPS_PER_BAR
		const chord = CHORDS[bar % CHORDS.length] ?? CHORDS[0]
		for (const midi of chord.triad) {
			beats.push({ step: at, voice: "pad", midi, steps: STEPS_PER_BAR, vel: 1 })
		}
		for (const [offset, up, vel] of BASS) {
			beats.push({ step: at + offset, voice: "bass", midi: chord.root + up, steps: 3, vel })
		}
		for (const offset of [0, 8]) {
			beats.push({ step: at + offset, voice: "kick", midi: 0, steps: 1, vel: 1 })
		}
		for (const offset of [2, 6, 10, 14]) {
			beats.push({ step: at + offset, voice: "hat", midi: 0, steps: 1, vel: 1 })
		}
		for (const [offset, vel] of [
			[4, 1],
			[7, 0.5],
			[12, 1],
			[15, 0.5],
		] as const) {
			beats.push({ step: at + offset, voice: "tok", midi: 0, steps: 1, vel })
		}
		;(MELODY[bar] ?? "").split(" ").forEach((token, slot) => {
			if (token !== ".") {
				beats.push({ step: at + slot * 2, voice: "bell", midi: midiOf(token), steps: 2, vel: 1 })
			}
		})
	}
	return beats
}

export const SCORE: ReadonlyArray<Beat> = build()

export const BEATS_BY_STEP: ReadonlyArray<ReadonlyArray<Beat>> = Array.from(
	{ length: LOOP_STEPS },
	(_, step) => SCORE.filter((beat) => beat.step === step),
)
