import type { PointId, Seat, StoneInstance } from "../renderer"
import type { Layout } from "./layout"
import { toScreen } from "./layout"
import { tileOf } from "./look"
import type { Fx } from "./look"
import type { Mover } from "./playback"
import { HOP_PEAK } from "./timeline"

/**
 * Floats per stone: `x, z, rise, scale` then `alpha, tile, ring, 0`. x and z are CSS pixels in the board plane,
 * and `tile` is the stone's cell in the look atlas, see `tileOf`.
 */
export const STRIDE = 8
/** The 37-point board plus the two copies a crossfade draws of the mover. */
export const MAX_INSTANCES = 64

/** Writes one stone's floats at slot `n` and returns the next slot, or `n` when the buffer is full. */
const put = (
	out: Float32Array,
	n: number,
	tile: number,
	x: number,
	z: number,
	rise: number,
	scale: number,
	alpha: number,
	ring: number,
) => {
	if ((n + 1) * STRIDE > out.length) {
		return n // shortcut: stones past the buffer are dropped, raise MAX_INSTANCES for a bigger board
	}
	const at = n * STRIDE
	out[at] = x
	out[at + 1] = z
	out[at + 2] = rise
	out[at + 3] = scale
	out[at + 4] = alpha
	out[at + 5] = tile
	out[at + 6] = ring
	out[at + 7] = 0
	return n + 1
}

/** Packs the resting stones, and the mover's copies, into `out`. Returns how many stones it wrote. Allocates nothing. */
export const writeInstances = (
	out: Float32Array,
	l: Layout,
	you: Seat,
	stones: ReadonlyArray<StoneInstance>,
	fx: ReadonlyMap<PointId, Fx>,
	mover: Mover | null = null,
): number => {
	let n = 0
	let moving: StoneInstance | null = null
	for (const st of stones) {
		if (mover && st.point === mover.point) {
			moving = st
			continue
		}
		const p = toScreen(l, st.point)
		if (p) {
			const f = fx.get(st.point)
			n = put(
				out,
				n,
				tileOf(st.seat, you, st.king),
				p.x,
				p.y,
				f?.rise ?? 0,
				f?.scale ?? 1,
				f?.alpha ?? 1,
				f?.ring ?? 0,
			)
		}
	}
	if (!mover || !moving) {
		return n
	}
	const tile = tileOf(moving.seat, you, moving.king)
	for (const m of mover.draws) {
		const a = toScreen(l, m.point)
		const b = m.to ? toScreen(l, m.to) : a
		if (a && b) {
			const x = a.x + (b.x - a.x) * m.u
			const z = a.y + (b.y - a.y) * m.u
			n = put(out, n, tile, x, z, m.arc * HOP_PEAK * l.scale, m.scale, m.alpha, 0)
		}
	}
	return n
}
