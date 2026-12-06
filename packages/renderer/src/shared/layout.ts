import type { BoardData, PointId, Seat } from "../renderer"

export type Pt = { x: number; y: number }

export type Layout = {
	/** CSS pixels between two neighbouring grid points. */
	scale: number
	positions: ReadonlyMap<PointId, Pt>
	frame: Pt & { w: number; h: number; radius: number; depth: number }
	/** Screen polygons of the gunungan triangles. Empty on the 25-point board. */
	triangles: ReadonlyArray<ReadonlyArray<Pt>>
}

// All in grid steps, measured from the Toy board design (72 px steps).
const PAD = 0.54 // points to frame edge
const MARGIN = 0.06 // frame edge to canvas edge
const DEPTH = 0.17 // the frame's lower edge
const RADIUS = 0.44
const PICK = 0.5 // a tap farther than this from every point picks nothing

const xy = (id: PointId): Pt => {
	const [x, y] = id.split(",").map(Number)
	return { x: x ?? 0, y: y ?? 0 }
}

/** Fits the board's bounding box into the canvas. Seat A starts at small y, so "A" turns the board half a turn. */
export const layout = (
	board: BoardData,
	size: { width: number; height: number },
	you: Seat,
): Layout => {
	const grid = board.points.map(xy)
	const [minX, maxX] = [Math.min(...grid.map((p) => p.x)), Math.max(...grid.map((p) => p.x))]
	const [minY, maxY] = [Math.min(...grid.map((p) => p.y)), Math.max(...grid.map((p) => p.y))]
	const edge = PAD + MARGIN
	const w = maxX - minX
	const h = maxY - minY
	const totalH = h + 2 * edge + DEPTH
	const scale = Math.max(0, Math.min(size.width / (w + 2 * edge), size.height / totalH))
	const left = (size.width - w * scale) / 2
	const top = (size.height - totalH * scale) / 2 + edge * scale
	const flip = you === "A"
	const at = (p: Pt): Pt => ({
		x: left + (flip ? maxX - p.x : p.x - minX) * scale,
		y: top + (flip ? maxY - p.y : p.y - minY) * scale,
	})
	const triangle = (...corners: Array<[number, number]>) => corners.map(([x, y]) => at({ x, y }))
	const has = (id: PointId) => board.points.includes(id)
	return {
		scale,
		positions: new Map(board.points.map((id) => [id, at(xy(id))])),
		frame: {
			x: left - PAD * scale,
			y: top - PAD * scale,
			w: (w + 2 * PAD) * scale,
			h: (h + 2 * PAD) * scale,
			radius: RADIUS * scale,
			depth: DEPTH * scale,
		},
		triangles: [
			...(has("0,0") ? [triangle([0, 0], [4, 0], [2, 2])] : []),
			...(has("0,8") ? [triangle([0, 8], [4, 8], [2, 6])] : []),
		],
	}
}

export const toScreen = (l: Layout, id: PointId): Pt | undefined => l.positions.get(id)

/** The nearest point to a tap, or null when no point is within half a step. */
export const pick = (l: Layout, x: number, y: number): PointId | null => {
	let best: PointId | null = null
	let bestD = (PICK * l.scale) ** 2
	for (const [id, p] of l.positions) {
		const d = (p.x - x) ** 2 + (p.y - y) ** 2
		if (d < bestD) {
			;[best, bestD] = [id, d]
		}
	}
	return best
}
