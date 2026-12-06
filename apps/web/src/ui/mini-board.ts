import { board, customRules, initialState, pointId } from "@damdaman/engine"
import type { Mode, PointId } from "@damdaman/engine"

// Units of the artboards in docs/design/screens (Landing, Setup): one grid step is 50, the frame sits 2 from the edge.
export const STEP = 50
const OFFSET = 28 // the first point, measured from the viewBox edge
export const FRAME = 2
export const DEPTH = 6 // room below the frame for its drop edge
export const STONE_R = 17

export const STONE = {
	A: { shade: "#9E2414", face: "#E8432C" },
	B: { shade: "#B9C6DC", face: "#FFFFFF", ring: "#1D3E8A" },
}

const at = (id: PointId | undefined) => {
	const [x = 0, y = 0] = (id ?? "0,0").split(",").map(Number)
	return { x, y }
}

export type MiniBoardGeometry = {
	width: number
	height: number
	/** Segments from a line's first point to its last, in viewBox units. */
	lines: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }>
	stones: ReadonlyArray<{ x: number; y: number; seat: "A" | "B" }>
	/** The gunungan triangles, theirs (top) then yours (bottom). Empty on the 25-point board. */
	triangles: ReadonlyArray<string>
}

/** Where everything sits for a mode, from the engine's board and start position. */
export const miniBoardGeometry = (mode: Mode): MiniBoardGeometry => {
	const b = board(mode)
	const ys = b.points.map((id) => at(id).y)
	const minY = Math.min(...ys)
	const px = (x: number) => OFFSET + x * STEP
	const py = (y: number) => OFFSET + (y - minY) * STEP
	const pt = (id: PointId) => `${px(at(id).x)},${py(at(id).y)}`
	return {
		width: 4 * STEP + 2 * OFFSET - 1,
		height: (Math.max(...ys) - minY) * STEP + 2 * OFFSET - 1,
		lines: b.lines.map((line) => {
			const [a, z] = [at(line.at(0)), at(line.at(-1))]
			return { x1: px(a.x), y1: py(a.y), x2: px(z.x), y2: py(z.y) }
		}),
		stones: [...initialState(customRules({ mode }), "A").board].map(([id, s]) => ({
			x: px(at(id).x),
			y: py(at(id).y),
			seat: s.seat,
		})),
		triangles:
			mode === 16
				? [
						[pt(pointId(0, 0)), pt(pointId(4, 0)), pt(pointId(2, 2))].join(" "),
						[pt(pointId(0, 8)), pt(pointId(4, 8)), pt(pointId(2, 6))].join(" "),
					]
				: [],
	}
}

/**
 * The frame and its drop edge, from a theme's edge numbers: the edge is the frame moved by (dx, dy) steps, at most DEPTH,
 * and both end inside the viewBox. A sideways drop is a print shadow with small corners, a drop straight down a rounded lip.
 */
export const frameRects = (
	size: { width: number; height: number },
	edge: { dx: number; dy: number },
) => {
	const ox = Math.min(Math.round(edge.dx * STEP), DEPTH)
	const oy = Math.min(Math.round(edge.dy * STEP), DEPTH)
	const w = size.width - FRAME - Math.max(FRAME, ox)
	const h = size.height - FRAME - Math.max(FRAME, oy)
	return {
		frame: { x: FRAME, y: FRAME, w, h, rx: 0.4 * STEP },
		shadow: { x: FRAME + ox, y: FRAME + oy, w, h, rx: edge.dx > 0 ? edge.dx * STEP : 0.44 * STEP },
	}
}
