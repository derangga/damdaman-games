/** One semitone as a `playbackRate` factor. The doc says × 1.06 per jump. */
const SEMITONE = 1.06
/** An octave of climb is enough: a path never has more jumps than a board has stones. */
const MAX_STEPS = 12

/** The `playbackRate` `steps` semitones up. 0 is the sound as it is. */
export const semitones = (steps: number): number =>
	SEMITONE ** Math.min(MAX_STEPS, Math.max(0, steps))

/** Moves a rate by up to ±`spread` so repeats don't sound identical. `roll` is a random number from 0 to 1. */
export const vary = (rate: number, roll: number, spread = 0.05): number =>
	rate * (1 + (roll * 2 - 1) * spread)
