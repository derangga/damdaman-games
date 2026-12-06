import type { Ctx2D } from "../shared/canvas"
import type { Layout } from "../shared/layout"
import { toScreen } from "../shared/layout"
import type { PointId, Seat, StoneInstance } from "../renderer"
import { LOOK, STONE_R, SUN, stoneLook } from "../shared/look"
import type { Fx } from "../shared/look"
import { STONE_STYLES } from "../shared/style"
import type { ResolvedStyle } from "../shared/style"

type Ctx = Ctx2D

// Hints, path and stones, from docs/design/visual-direction (Main and Stones). The board is in board-art.ts.
const INK = "#14110B"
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

/** A dashed yellow ring on a point a stone can land on. A ring around a stone is drawn larger and without the fill. */
export const drawHints = (
	c: Ctx,
	l: Layout,
	hints: ReadonlyArray<PointId>,
	occupied: ReadonlySet<PointId> = new Set(),
) => {
	const s = l.scale
	for (const id of hints) {
		const p = toScreen(l, id)
		if (!p) {
			continue
		}
		const stone = occupied.has(id)
		circle(c, p.x, p.y, s * STONE_R * (stone ? 1.2 : 1))
		if (!stone) {
			c.fillStyle = `${SUN}40`
			c.fill()
		}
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
	if (pts.length < 2) {
		return
	}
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

/**
 * You are white with a navy ring and dot, the opponent is solid red, so the sides differ in shape too. Glossy has a
 * highlight and a soft shadow, Paper a flat face with a navy cut-out shadow. A king carries the same crown in both.
 */
export const drawStone = (
	c: Ctx,
	l: Layout,
	st: Pick<StoneInstance, "seat" | "king">,
	at: { x: number; y: number },
	you: Seat,
	{ alpha = 1, scale = 1, rise = 0, ring = 0 }: Fx = {},
	style: ResolvedStyle = "glossy",
) => {
	const base = l.scale * STONE_R
	const r = base * scale
	const { x } = at
	const y = at.y - rise
	const side = stoneLook(st.seat, you)
	const look = LOOK[side]
	const paint = STONE_STYLES[style]
	c.save()
	c.globalAlpha = alpha
	// The shadow stays on the ground and widens as the stone floats.
	circle(
		c,
		x + base * paint.offset.x,
		at.y + base * paint.offset.y,
		base * scale * (1 + rise / (base * 4)),
	)
	c.fillStyle = paint.shadow[side]
	c.fill()
	if (ring > 0) {
		c.globalAlpha = alpha * ring
		circle(c, x, y, r * 1.22)
		c.strokeStyle = SUN
		c.lineWidth = r * 0.16
		c.stroke()
		c.globalAlpha = alpha
	}
	if (side === "you") {
		circle(c, x, y, r * paint.ringRadius)
		c.fillStyle = "#FFFFFF"
		c.fill()
		c.strokeStyle = paint.ring
		c.lineWidth = r * paint.ringWidth
		c.stroke()
		if (!st.king) {
			circle(c, x, y, r * 0.24)
			c.fillStyle = paint.ring
			c.fill()
		}
	} else {
		circle(c, x, y, r)
		c.fillStyle = "#E8432C"
		c.fill()
		if (style === "glossy") {
			c.beginPath()
			c.ellipse(x - r * 0.25, y - r * 0.4, r * 0.45, r * 0.25, 0, 0, Math.PI * 2)
			c.fillStyle = "#FFFFFF73"
			c.fill()
		} else {
			c.beginPath()
			c.moveTo(x - r, y)
			c.lineTo(x + r, y)
			c.strokeStyle = "#FFFFFF59"
			c.lineWidth = r * 0.12
			c.stroke()
		}
	}
	if (st.king) {
		drawCrown(c, x, y, r, look)
	}
	c.restore()
}

/** Every stone but `hidden`, which the caller draws itself. `fx` says how a stone differs from resting. */
export const drawStones = (
	c: Ctx,
	l: Layout,
	stones: ReadonlyArray<StoneInstance>,
	you: Seat,
	fx: ReadonlyMap<PointId, Fx> = new Map(),
	hidden: PointId | null = null,
	style: ResolvedStyle = "glossy",
) => {
	for (const st of stones) {
		const p = st.point === hidden ? undefined : toScreen(l, st.point)
		if (p) {
			drawStone(c, l, st, p, you, fx.get(st.point), style)
		}
	}
}
