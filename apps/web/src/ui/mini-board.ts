import { board, customRules, initialState, pointId } from "@damdaman/engine"
import type { Mode, PointId, Seat } from "@damdaman/engine"

export const STEP = 50
const OFFSET = 28
export const FRAME = 2
export const DEPTH = 6
export const STONE_R = 17

export const STONE = {
	A: { shade: "#9E2414", face: "#E8432C" },
	B: { shade: "#B9C6DC", face: "#FFFFFF", ring: "#1D3E8A" },
}

const at = (id: PointId | undefined) => {
	const [x = 0, y = 0] = (id ?? "0,0").split(",").map(Number)
	return { x, y }
}

export type PlacedStone = { point: PointId; seat: Seat; king?: boolean }

export type MiniBoardOptions = {
	stones?: ReadonlyArray<PlacedStone>
	path?: ReadonlyArray<PointId>
}

const HEAD = 15

export type MiniBoardGeometry = {
	width: number
	height: number
	lines: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }>
	stones: ReadonlyArray<{ x: number; y: number; seat: Seat; king: boolean }>
	path: { line: string; head: string } | null
	triangles: ReadonlyArray<string>
}

type Xy = { x: number; y: number }

const round = (n: number) => Math.round(n * 10) / 10
const list = (points: ReadonlyArray<Xy>) =>
	points.map((p) => `${round(p.x)},${round(p.y)}`).join(" ")

const arrow = (points: ReadonlyArray<Xy>) => {
	const from = points.at(-2) ?? { x: 0, y: 0 }
	const tip = points.at(-1) ?? from
	const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1
	const [ux, uy] = [(tip.x - from.x) / length, (tip.y - from.y) / length]
	const base = { x: tip.x - ux * HEAD, y: tip.y - uy * HEAD }
	const side = HEAD * 0.6
	return {
		line: list([...points.slice(0, -1), base]),
		head: list([
			tip,
			{ x: base.x - uy * side, y: base.y + ux * side },
			{ x: base.x + uy * side, y: base.y - ux * side },
		]),
	}
}

export const miniBoardGeometry = (
	mode: Mode,
	{ stones, path }: MiniBoardOptions = {},
): MiniBoardGeometry => {
	const b = board(mode)
	const ys = b.points.map((id) => at(id).y)
	const minY = Math.min(...ys)
	const px = (x: number) => OFFSET + x * STEP
	const py = (y: number) => OFFSET + (y - minY) * STEP
	const pt = (id: PointId) => `${px(at(id).x)},${py(at(id).y)}`
	const placed: ReadonlyArray<PlacedStone> =
		stones ??
		[...initialState(customRules({ mode }), "A").board].map(([point, s]) => ({
			point,
			seat: s.seat,
		}))
	return {
		width: 4 * STEP + 2 * OFFSET - 1,
		height: (Math.max(...ys) - minY) * STEP + 2 * OFFSET - 1,
		lines: b.lines.map((line) => {
			const [a, z] = [at(line.at(0)), at(line.at(-1))]
			return { x1: px(a.x), y1: py(a.y), x2: px(z.x), y2: py(z.y) }
		}),
		stones: placed.map(({ point, seat, king = false }) => ({
			x: px(at(point).x),
			y: py(at(point).y),
			seat,
			king,
		})),
		path:
			path && path.length >= 2
				? arrow(path.map((id) => ({ x: px(at(id).x), y: py(at(id).y) })))
				: null,
		triangles:
			mode === 16
				? [
						[pt(pointId(0, 0)), pt(pointId(4, 0)), pt(pointId(2, 2))].join(" "),
						[pt(pointId(0, 8)), pt(pointId(4, 8)), pt(pointId(2, 6))].join(" "),
					]
				: [],
	}
}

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
