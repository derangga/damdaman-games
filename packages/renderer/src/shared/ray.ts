import type { PointId } from "../renderer"
import { pick } from "./layout"
import type { Layout } from "./layout"
import { transformPoint } from "./mat4"
import type { Mat4 } from "./mat4"

/**
 * Casts a ray through the CSS pixel (x, y), finds where it meets the board plane y = 0, and picks the nearest point
 * within half a step, the same rule as the Canvas 2D `pick`.
 */
export const rayPick = (
	invViewProj: Mat4,
	l: Layout,
	x: number,
	y: number,
	size: { width: number; height: number },
): PointId | null => {
	const nx = (x / size.width) * 2 - 1
	const ny = 1 - (y / size.height) * 2
	const [ox, oy, oz] = transformPoint(invViewProj, nx, ny, -1)
	const [fx, fy, fz] = transformPoint(invViewProj, nx, ny, 1)
	if (Math.abs(fy - oy) < 1e-9) {
		return null // a ray parallel to the board never meets it
	}
	const t = -oy / (fy - oy)
	return pick(l, ox + (fx - ox) * t, oz + (fz - oz) * t)
}
