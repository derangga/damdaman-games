import { board } from "@damdaman/engine"
import type { Mode } from "@damdaman/engine"
import { layout, toScreen } from "@damdaman/renderer"
import { createMemo, createSignal, onSettled, Show } from "solid-js"
import { useReducedMotion } from "../ui/useReducedMotion"
import type { Guide } from "./lesson"

/** The ring around the stone to move, in grid steps: just outside the renderer's hint ring (the stone is 0.34, its hint 0.41). */
const RING = 0.46
const HEAD = 0.26

type Size = { width: number; height: number }
type Pt = { x: number; y: number }

/**
 * A ring on the stone to move and an arrow to where it goes, drawn over the canvas. The SVG fills the board's box,
 * which is the canvas's box too, so the renderer's `layout` places the points the same way it places the stones.
 * It takes no taps. A point the board does not have draws nothing.
 */
export const GuideLayer = (props: { guide: Guide | undefined; mode: Mode }) => {
	let svg: SVGSVGElement | undefined
	const [size, setSize] = createSignal<Size | null>(null)
	const reduced = useReducedMotion()
	const data = createMemo(() => board(props.mode))

	onSettled(() => {
		const target = svg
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
	})

	const placed = createMemo(() => {
		const s = size()
		return s ? layout(data(), s, "A") : null
	})
	const ring = createMemo(() => {
		const p = placed()
		return p && props.guide ? toScreen(p, props.guide.ring) : undefined
	})
	const arrow = createMemo(() => {
		const p = placed()
		const points = props.guide?.arrow
		if (!p || !points) {
			return undefined
		}
		const [from, to] = [toScreen(p, points[0]), toScreen(p, points[1])]
		return from && to ? { from, to } : undefined
	})
	const viewBox = () => {
		const s = size()
		return s ? `0 0 ${s.width} ${s.height}` : undefined
	}

	return (
		<svg ref={(node) => (svg = node)} class="guide-layer" viewBox={viewBox()} aria-hidden="true">
			<Show when={placed()}>
				{(p) => (
					<>
						<Show when={ring()}>
							{(at) => (
								<g class="guide-ring" data-pulse={reduced() ? "false" : "true"}>
									<circle class="guide-halo" cx={at().x} cy={at().y} r={RING * p().scale} />
									<circle cx={at().x} cy={at().y} r={RING * p().scale} />
								</g>
							)}
						</Show>
						<Show when={arrow()}>
							{(line) => <Arrow from={line().from} to={line().to} scale={p().scale} />}
						</Show>
					</>
				)}
			</Show>
		</svg>
	)
}

/** A line with a head at `to`, kept clear of the stone at `from` so the ring and the arrow do not pile up. */
const Arrow = (props: { from: Pt; to: Pt; scale: number }) => {
	// Nothing when the points sit on each other, or the stone's ring already covers the way.
	const stem = createMemo(() => {
		const from = props.from
		const to = props.to
		const length = Math.hypot(to.x - from.x, to.y - from.y)
		if (length === 0) {
			return null
		}
		const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length]
		const start = RING * props.scale * 0.85
		const tip = length - 0.12 * props.scale
		if (tip <= start) {
			return null
		}
		const head = HEAD * props.scale
		const base = { x: from.x + ux * (tip - head), y: from.y + uy * (tip - head) }
		const [px, py] = [-uy * head * 0.6, ux * head * 0.6]
		const [x1, y1] = [from.x + ux * start, from.y + uy * start]
		const points = [
			`${from.x + ux * tip},${from.y + uy * tip}`,
			`${base.x + px},${base.y + py}`,
			`${base.x - px},${base.y - py}`,
		].join(" ")
		return { x1, y1, base, points }
	})
	return (
		<Show when={stem()}>
			{(s) => (
				<g class="guide-arrow">
					<line class="guide-halo" x1={s().x1} y1={s().y1} x2={s().base.x} y2={s().base.y} />
					<line x1={s().x1} y1={s().y1} x2={s().base.x} y2={s().base.y} />
					<polygon points={s().points} />
				</g>
			)}
		</Show>
	)
}
