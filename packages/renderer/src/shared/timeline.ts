import type { AnimStep, PointId } from "../renderer"
import { clamp01, easeInOut, easeOut } from "./ease"

/** Milliseconds, from docs/game/motion-and-sound.md. */
export const MS = {
	lift: 140,
	putDown: 120,
	slide: 200,
	slidePerExtraPoint: 60,
	slideMax: 400,
	hop: 260,
	pause: 60,
	land: 100,
	leave: 180,
	pop: 220,
	crossfade: 120,
} as const

export const HOP_PEAK = 0.5 // of a grid step
export const LAND_SCALE = 1.04
export const LEAVE_SCALE = 0.85
export const POP_SCALE = 1.15

export type Segment = {
	kind: "slide" | "hop" | "fade"
	from: PointId
	to: PointId
	start: number
	duration: number
}
export type Leave = { point: PointId; start: number; duration: number; scaleTo: number }
export type Plan = {
	mover: PointId | null
	segments: ReadonlyArray<Segment>
	landAt: number | null
	leaves: ReadonlyArray<Leave>
	total: number
}

const xy = (id: PointId) => {
	const [x, y] = id.split(",").map(Number)
	return { x: x ?? 0, y: y ?? 0 }
}

const between = (a: PointId, b: PointId) => {
	const [p, q] = [xy(a), xy(b)]
	const n = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y))
	const [dx, dy] = [(q.x - p.x) / n, (q.y - p.y) / n]
	const inner = Array.from(
		{ length: Math.max(0, n - 1) },
		(_, i) => `${p.x + dx * (i + 1)},${p.y + dy * (i + 1)}`,
	)
	return { n, inner }
}

const edge = (reduced: boolean, jumps: boolean, n: number): Pick<Segment, "kind" | "duration"> => {
	if (reduced) {
		return { kind: "fade", duration: MS.crossfade }
	}
	if (jumps) {
		return { kind: "hop", duration: MS.hop }
	}
	return {
		kind: "slide",
		duration: Math.min(MS.slideMax, MS.slide + MS.slidePerExtraPoint * (n - 1)),
	}
}

export const plan = (step: AnimStep, reduced: boolean): Plan => {
	const { path, captured } = step
	const segments: Array<Segment> = []
	const leaves: Array<Leave> = []
	let t = 0
	let left = [...captured]
	for (const [i, from] of path.slice(0, -1).entries()) {
		const to = path[i + 1]
		if (to === undefined) {
			break
		}
		const { n, inner } = between(from, to)
		const jumped = left.filter((point) => inner.includes(point))
		left = left.filter((point) => !jumped.includes(point))
		const { kind, duration } = edge(reduced, jumped.length > 0, n)
		segments.push({ kind, from, to, start: t, duration })
		for (const point of jumped) {
			leaves.push(
				reduced
					? { point, start: t, duration: MS.crossfade, scaleTo: 1 }
					: { point, start: t + duration / 2, duration: MS.leave, scaleTo: LEAVE_SCALE },
			)
		}
		t += duration + (reduced ? 0 : MS.pause)
	}
	for (const point of left) {
		leaves.push(
			reduced
				? { point, start: 0, duration: MS.crossfade, scaleTo: 1 }
				: { point, start: 0, duration: MS.pop, scaleTo: POP_SCALE },
		)
	}
	const end = segments.length ? t - (reduced ? 0 : MS.pause) : 0
	const landAt = !reduced && segments.length ? end : null
	const total = Math.max(
		landAt === null ? end : landAt + MS.land,
		...leaves.map((leave) => leave.start + leave.duration),
	)
	return { mover: segments.length ? (path[0] ?? null) : null, segments, landAt, leaves, total }
}

export type MoverDraw = {
	point: PointId
	to: PointId | null
	u: number
	arc: number
	alpha: number
	scale: number
}
export type Frame = {
	mover: ReadonlyArray<MoverDraw>
	leaves: ReadonlyMap<PointId, { alpha: number; scale: number }>
}

export const sample = (p: Plan, t: number): Frame => {
	const leaves = new Map<PointId, { alpha: number; scale: number }>()
	for (const leave of p.leaves) {
		const u = easeOut(clamp01((t - leave.start) / leave.duration))
		leaves.set(leave.point, { alpha: 1 - u, scale: 1 + (leave.scaleTo - 1) * u })
	}
	return { mover: moverAt(p, t), leaves }
}

const rest = (point: PointId, scale = 1): Array<MoverDraw> => [
	{ point, to: null, u: 0, arc: 0, alpha: 1, scale },
]

const moverAt = (p: Plan, t: number): Array<MoverDraw> => {
	const first = p.segments[0]
	const last = p.segments.at(-1)
	if (!first || !last) {
		return []
	}
	if (t < first.start) {
		return rest(first.from)
	}
	const seg = p.segments.find((s) => t < s.start + s.duration)
	if (!seg) {
		const u = p.landAt === null ? 1 : easeOut(clamp01((t - p.landAt) / MS.land))
		return rest(last.to, LAND_SCALE + (1 - LAND_SCALE) * u)
	}
	if (t < seg.start) {
		return rest(seg.from)
	}
	const raw = clamp01((t - seg.start) / seg.duration)
	if (seg.kind === "fade") {
		const u = easeOut(raw)
		return [
			{ point: seg.from, to: null, u: 0, arc: 0, alpha: 1 - u, scale: 1 },
			{ point: seg.to, to: null, u: 0, arc: 0, alpha: u, scale: 1 },
		]
	}
	return [
		{
			point: seg.from,
			to: seg.to,
			u: easeInOut(raw),
			arc: seg.kind === "hop" ? Math.sin(Math.PI * raw) : 0,
			alpha: 1,
			scale: 1,
		},
	]
}
