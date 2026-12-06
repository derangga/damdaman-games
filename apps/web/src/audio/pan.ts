import { board } from "@damdaman/engine"
import type { Mode, Seat } from "@damdaman/engine"

/** A point id is "x,y". The renderer's plan hands them over as plain strings. */
const xOf = (point: string) => Number(point.split(",")[0])

/**
 * Where a point sits across the board, -1 at the left edge and +1 at the right, as the player sees it. Seat A at the
 * bottom turns the board half a turn, like `layout` in the renderer, so the left and right swap.
 */
export const panOf = (mode: Mode, bottom: Seat, ...points: ReadonlyArray<string>): number => {
	const xs = board(mode).points.map(xOf)
	const [min, max] = [Math.min(...xs), Math.max(...xs)]
	if (points.length === 0 || max === min) {
		return 0
	}
	const x = points.reduce((sum, point) => sum + xOf(point), 0) / points.length
	const across = (x - min) / (max - min)
	return (bottom === "A" ? 1 - across : across) * 2 - 1
}
