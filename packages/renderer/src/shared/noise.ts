// Seeded noise for the board textures. The same seed always gives the same picture, so a repaint never flickers.

/** mulberry32: a function that returns the next number in 0..1 of the sequence for `seed`. */
export const rng = (seed: number): (() => number) => {
	let a = seed >>> 0
	return () => {
		a = (a + 0x6d_2b_79_f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
}

/** FNV-1a, to turn a name into a seed. */
export const seedOf = (text: string): number => {
	let h = 0x81_1c_9d_c5
	for (let i = 0; i < text.length; i++) {
		h = Math.imul(h ^ text.charCodeAt(i), 0x01_00_01_93)
	}
	return h >>> 0
}

/** Black pixels whose alpha is film grain, 0 to 40 percent, as RGBA bytes. Two samples per pixel pull it toward the middle like fractal noise. */
export const grainPixels = (size: number, seed: number): Uint8ClampedArray<ArrayBuffer> => {
	const rand = rng(seed)
	const out = new Uint8ClampedArray(size * size * 4)
	for (let i = 3; i < out.length; i += 4) {
		out[i] = ((rand() + rand()) / 2) * 0.4 * 255
	}
	return out
}

// The shapes below are in grid steps, measured from the top left of the board frame.

export type Pebble = { x: number; y: number; rx: number; ry: number }
export type Chip = { points: ReadonlyArray<readonly [number, number]>; color: number }
export type Wave = {
	y: number
	amplitude: number
	wavelength: number
	phase: number
	width: number
}

// Densities measured from the design files: 13 pebbles, about 130 chips and 31 grain lines on a 5 x 9 step frame.
const PEBBLES_PER_STEP2 = 0.28
const CHIPS_PER_STEP2 = 2.85
const WAVES_PER_STEP = 3.4

export const pebbles = (seed: number, w: number, h: number): Array<Pebble> => {
	const rand = rng(seed)
	return Array.from({ length: Math.round(w * h * PEBBLES_PER_STEP2) }, () => ({
		x: rand() * w,
		y: rand() * h,
		rx: 0.047 + rand() * 0.047,
		ry: 0.029 + rand() * 0.036,
	}))
}

/** Five-sided chips of `colors` kinds, mostly small. */
export const chips = (seed: number, w: number, h: number, colors: number): Array<Chip> => {
	const rand = rng(seed)
	return Array.from({ length: Math.round(w * h * CHIPS_PER_STEP2) }, () => {
		const [cx, cy] = [rand() * w, rand() * h]
		const r = 0.03 + 0.095 * rand() ** 2
		const turn = rand() * Math.PI * 2
		const points = Array.from({ length: 5 }, (_, i) => {
			const angle = turn + ((i + rand() * 0.5) / 5) * Math.PI * 2
			const reach = r * (0.6 + rand() * 0.4)
			return [cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach] as const
		})
		return { points, color: Math.floor(rand() * colors) }
	})
}

/** Grain lines running across the frame, one in each equal band so they spread out. */
export const waves = (seed: number, h: number): Array<Wave> => {
	const rand = rng(seed)
	const count = Math.round(h * WAVES_PER_STEP)
	return Array.from({ length: count }, (_, i) => ({
		y: ((i + rand()) / count) * h,
		amplitude: 0.05 + rand() * 0.15,
		wavelength: 1.8 + rand() * 0.4,
		phase: rand() * Math.PI * 2,
		width: 0.015 + rand() * 0.02,
	}))
}

/** Sideways offsets for the `n + 1` points of a chalk line, each within `peak`, smoothed so the line wanders. */
export const wobble = (seed: number, n: number, peak: number): Array<number> => {
	const rand = rng(seed)
	let v = 0
	return Array.from({ length: n + 1 }, () => {
		v = (v + (rand() * 2 - 1) * peak) * 0.7
		return Math.max(-peak, Math.min(peak, v))
	})
}
