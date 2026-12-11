const SEMITONE = 1.06
const MAX_STEPS = 12

export const semitones = (steps: number): number =>
	SEMITONE ** Math.min(MAX_STEPS, Math.max(0, steps))

export const vary = (rate: number, roll: number, spread = 0.05): number =>
	rate * (1 + (roll * 2 - 1) * spread)
