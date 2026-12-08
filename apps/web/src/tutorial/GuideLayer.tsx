import { board } from "@damdaman/engine"
import type { Mode } from "@damdaman/engine"
import { layout, toScreen } from "@damdaman/renderer"
import { useEffect, useMemo, useRef, useState } from "react"
import { useReducedMotion } from "../ui/useReducedMotion"
import type { Guide } from "./lesson"

/** The ring around the stone to move, in grid steps: just outside the renderer's hint ring (the stone is 0.34, its hint 0.41). */
const RING = 0.46
const HEAD = 0.26

type Size = { width: number; height: number }

/**
 * A ring on the stone to move and an arrow to where it goes, drawn over the canvas. The SVG fills the board's box,
 * which is the canvas's box too, so the renderer's `layout` places the points the same way it places the stones.
 * It takes no taps. A point the board does not have draws nothing.
 */
export const GuideLayer = ({ guide, mode }: { guide: Guide | undefined; mode: Mode }) => {
	const svg = useRef<SVGSVGElement>(null)
	const [size, setSize] = useState<Size | null>(null)
	const reduced = useReducedMotion()
	const data = useMemo(() => board(mode), [mode])

	useEffect(() => {
		const target = svg.current
		if (!target) {
			return
		}
		const observer = new ResizeObserver(([entry]) => {
			if (entry) {
				setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
			}
		})
		observer.observe(target)
		return () => observer.disconnect()
	}, [])

	const placed = useMemo(() => (size ? layout(data, size, "A") : null), [data, size])
	const ring = placed && guide ? toScreen(placed, guide.ring) : undefined
	const from = placed && guide?.arrow ? toScreen(placed, guide.arrow[0]) : undefined
	const to = placed && guide?.arrow ? toScreen(placed, guide.arrow[1]) : undefined

	return (
		<svg
			ref={svg}
			className="guide-layer"
			viewBox={size ? `0 0 ${size.width} ${size.height}` : undefined}
			aria-hidden="true"
		>
			{placed && ring && (
				<g className="guide-ring" data-pulse={!reduced}>
					<circle className="guide-halo" cx={ring.x} cy={ring.y} r={RING * placed.scale} />
					<circle cx={ring.x} cy={ring.y} r={RING * placed.scale} />
				</g>
			)}
			{placed && from && to && <Arrow from={from} to={to} scale={placed.scale} />}
		</svg>
	)
}

/** A line with a head at `to`, kept clear of the stone at `from` so the ring and the arrow do not pile up. */
const Arrow = ({
	from,
	to,
	scale,
}: {
	from: { x: number; y: number }
	to: { x: number; y: number }
	scale: number
}) => {
	const length = Math.hypot(to.x - from.x, to.y - from.y)
	if (length === 0) {
		return null
	}
	const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length]
	const start = RING * scale * 0.85
	const tip = length - 0.12 * scale
	if (tip <= start) {
		return null
	}
	const head = HEAD * scale
	const base = { x: from.x + ux * (tip - head), y: from.y + uy * (tip - head) }
	const [px, py] = [-uy * head * 0.6, ux * head * 0.6]
	const [x1, y1] = [from.x + ux * start, from.y + uy * start]
	const points = [
		`${from.x + ux * tip},${from.y + uy * tip}`,
		`${base.x + px},${base.y + py}`,
		`${base.x - px},${base.y - py}`,
	].join(" ")
	return (
		<g className="guide-arrow">
			<line className="guide-halo" x1={x1} y1={y1} x2={base.x} y2={base.y} />
			<line x1={x1} y1={y1} x2={base.x} y2={base.y} />
			<polygon points={points} />
		</g>
	)
}
