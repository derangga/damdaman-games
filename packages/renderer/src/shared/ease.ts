const at = (t: number, a: number, b: number) =>
	3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t ** 2 + t ** 3

/** A CSS cubic-bezier(x1, y1, x2, y2) as a function of progress 0..1, solved by bisection on x. */
const cubicBezier = (x1: number, y1: number, x2: number, y2: number) => {
	return (x: number) => {
		if (x <= 0) {
			return 0
		}
		if (x >= 1) {
			return 1
		}
		let [lo, hi] = [0, 1]
		for (let i = 0; i < 24; i++) {
			const mid = (lo + hi) / 2
			if (at(mid, x1, x2) < x) {
				lo = mid
			} else {
				hi = mid
			}
		}
		return at((lo + hi) / 2, y1, y2)
	}
}

// The motion tokens of apps/web/src/tokens.css.
export const easeOut = cubicBezier(0.23, 1, 0.32, 1)
export const easeInOut = cubicBezier(0.37, 0, 0.63, 1)

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
