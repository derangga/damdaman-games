import type { Layout } from "../shared/layout"
import { toScreen } from "../shared/layout"
import type { BoardData, PointId, Seat, StoneInstance } from "../renderer"
import { stoneLook } from "../shared/look"

type Ctx = CanvasRenderingContext2D

// Toy board and Glossy stones, from docs/design/visual-direction (Main and Stones).
const FRAME = "#FFE2A8"
const FRAME_EDGE = "#C9861F"
const TRIANGLE = "#FFD27A"
const LINE = "#E39A2C"
const DOT = "#B8700E"
const SUN = "#FFD60A"
const INK = "#14110B"
const NAVY = "#1D3E8A"
const STONE_R = 0.34 // of a grid step
// A crown on a stone of radius 1, centred on the stone.
const CROWN: ReadonlyArray<readonly [number, number]> = [
	[-0.55, 0.19],
	[-0.55, -0.3],
	[-0.25, -0.03],
	[0, -0.41],
	[0.25, -0.03],
	[0.55, -0.3],
	[0.55, 0.19],
]

const circle = (c: Ctx, x: number, y: number, r: number) => {
	c.beginPath()
	c.arc(x, y, r, 0, Math.PI * 2)
}

export const drawBoard = (c: Ctx, l: Layout, board: BoardData) => {
	const { frame: f, scale: s } = l
	c.fillStyle = FRAME_EDGE
	c.beginPath()
	c.roundRect(f.x, f.y + f.depth, f.w, f.h, f.radius)
	c.fill()
	c.fillStyle = FRAME
	c.beginPath()
	c.roundRect(f.x, f.y, f.w, f.h, f.radius)
	c.fill()

	c.fillStyle = c.strokeStyle = TRIANGLE
	c.lineWidth = s * 0.5
	c.lineJoin = "round"
	for (const t of l.triangles) {
		c.beginPath()
		t.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
		c.closePath()
		c.fill()
		c.stroke()
	}

	c.strokeStyle = LINE
	c.lineWidth = s * 0.11
	c.lineCap = "round"
	c.beginPath()
	for (const line of board.lines) {
		// Every line is straight, so its two ends are enough.
		const a = toScreen(l, line[0] ?? "")
		const b = toScreen(l, line[line.length - 1] ?? "")
		if (!a || !b) continue
		c.moveTo(a.x, a.y)
		c.lineTo(b.x, b.y)
	}
	c.stroke()

	c.fillStyle = DOT
	for (const p of l.positions.values()) {
		circle(c, p.x, p.y, s * 0.11)
		c.fill()
	}
}

/** A dashed yellow ring on a point a stone can land on. */
export const drawHints = (c: Ctx, l: Layout, hints: ReadonlyArray<PointId>) => {
	const s = l.scale
	for (const id of hints) {
		const p = toScreen(l, id)
		if (!p) continue
		circle(c, p.x, p.y, s * STONE_R)
		c.fillStyle = `${SUN}40`
		c.fill()
		c.strokeStyle = INK
		c.lineWidth = s * 0.072
		c.stroke()
		c.strokeStyle = SUN
		c.lineWidth = s * 0.04
		c.setLineDash([s * 0.11, s * 0.073])
		c.stroke()
		c.setLineDash([])
	}
}

/** The jump path in sun yellow, with a numbered ring on each landing point. */
export const drawPath = (c: Ctx, l: Layout, path: ReadonlyArray<PointId>) => {
	const s = l.scale
	const pts = path.flatMap((id) => toScreen(l, id) ?? [])
	if (pts.length < 2) return
	c.lineCap = c.lineJoin = "round"
	c.beginPath()
	pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)))
	c.strokeStyle = `${INK}99`
	c.lineWidth = s * 0.14
	c.stroke()
	c.strokeStyle = SUN
	c.lineWidth = s * 0.072
	c.setLineDash([s * 0.12, s * 0.1])
	c.stroke()
	c.setLineDash([])
	drawHints(c, l, path.slice(1))
	c.font = `700 ${s * 0.2}px Fredoka, system-ui, sans-serif`
	c.textAlign = "center"
	c.textBaseline = "middle"
	pts.slice(1).forEach((p, i) => {
		circle(c, p.x + s * 0.24, p.y - s * 0.24, s * 0.17)
		c.fillStyle = SUN
		c.fill()
		c.strokeStyle = INK
		c.lineWidth = s * 0.018
		c.stroke()
		c.fillStyle = INK
		c.fillText(String(i + 1), p.x + s * 0.24, p.y - s * 0.24)
	})
}

const LOOK = {
	you: { shadow: "#B9C6DC", crown: SUN, crownEdge: "#B38F00" },
	opponent: { shadow: "#9E2414", crown: "#FFFFFF", crownEdge: "#9E2414" },
}

const drawCrown = (c: Ctx, x: number, y: number, r: number, look: typeof LOOK.you) => {
	c.beginPath()
	CROWN.forEach(([dx, dy], i) =>
		i ? c.lineTo(x + dx * r, y + dy * r) : c.moveTo(x + dx * r, y + dy * r),
	)
	c.closePath()
	c.fillStyle = look.crown
	c.strokeStyle = look.crownEdge
	c.lineWidth = r * 0.08
	c.lineJoin = "round"
	c.fill()
	c.stroke()
}

/** You are white with a navy ring and dot, the opponent is solid red, so the sides differ in shape too. */
export const drawStones = (c: Ctx, l: Layout, stones: ReadonlyArray<StoneInstance>, you: Seat) => {
	const r = l.scale * STONE_R
	for (const st of stones) {
		const p = toScreen(l, st.point)
		if (!p) continue
		const side = stoneLook(st.seat, you)
		const look = LOOK[side]
		circle(c, p.x, p.y + r * 0.2, r)
		c.fillStyle = look.shadow
		c.fill()
		if (side === "you") {
			circle(c, p.x, p.y, r * 0.88)
			c.fillStyle = "#FFFFFF"
			c.fill()
			c.strokeStyle = NAVY
			c.lineWidth = r * 0.24
			c.stroke()
			if (!st.king) {
				circle(c, p.x, p.y, r * 0.24)
				c.fillStyle = NAVY
				c.fill()
			}
		} else {
			circle(c, p.x, p.y, r)
			c.fillStyle = "#E8432C"
			c.fill()
			c.beginPath()
			c.ellipse(p.x - r * 0.25, p.y - r * 0.4, r * 0.45, r * 0.25, 0, 0, Math.PI * 2)
			c.fillStyle = "#FFFFFF73"
			c.fill()
		}
		if (st.king) drawCrown(c, p.x, p.y, r, look)
	}
}
