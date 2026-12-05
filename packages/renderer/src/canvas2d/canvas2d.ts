import type { AnimStep, BoardData, PointId, Renderer, Seat, StoneInstance } from "../renderer"
import { layout, pick } from "../shared/layout"
import type { Layout } from "../shared/layout"
import { drawBoard, drawHints, drawPath, drawStones } from "./draw"

/** The content box in CSS pixels, the same box the ResizeObserver reports. */
const contentSize = (el: HTMLElement): [number, number] => {
	const cs = getComputedStyle(el)
	const pad = (a: string, b: string) => parseFloat(a) + parseFloat(b)
	return [
		el.clientWidth - pad(cs.paddingLeft, cs.paddingRight),
		el.clientHeight - pad(cs.paddingTop, cs.paddingBottom),
	]
}

export const createCanvas2DRenderer = (): Renderer => {
	let canvas: HTMLCanvasElement | null = null
	let ctx: CanvasRenderingContext2D | null = null
	let observer: ResizeObserver | null = null
	let size = { width: 0, height: 0 }
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B" // unflipped until the match says otherwise
	let stones: ReadonlyArray<StoneInstance> = []
	let path: ReadonlyArray<PointId> = []
	let hints: ReadonlyArray<PointId> = []

	const currentLayout = (): Layout | null =>
		board.points.length && size.width && size.height ? layout(board, size, you) : null

	const redraw = () => {
		const l = currentLayout()
		if (!ctx || !l) return
		// Reset the transform each time so the buffer is cleared in device pixels.
		ctx.setTransform(1, 0, 0, 1, 0, 0)
		ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
		const dpr = ctx.canvas.width / size.width
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		drawBoard(ctx, l, board)
		drawHints(ctx, l, hints)
		drawPath(ctx, l, path)
		drawStones(ctx, l, stones, you)
	}

	// shortcut: reads devicePixelRatio per resize, so a zoom that keeps the CSS size stays blurry until the next resize.
	const resize = (width: number, height: number) => {
		if (!canvas) return
		size = { width, height }
		const dpr = window.devicePixelRatio || 1
		canvas.width = Math.round(width * dpr)
		canvas.height = Math.round(height * dpr)
		redraw()
	}

	// Only the Toy board and Glossy stones exist so far, so the theme and style are accepted and ignored.
	const noop = () => {}

	return {
		async init(target) {
			if (!(target instanceof HTMLCanvasElement)) {
				throw new Error("The Canvas 2D renderer needs an HTMLCanvasElement")
			}
			observer?.disconnect()
			canvas = target
			ctx = target.getContext("2d")
			if (!ctx) throw new Error("Canvas 2D is not available")
			observer = new ResizeObserver((entries) => {
				const rect = entries.at(-1)?.contentRect
				if (rect) resize(rect.width, rect.height)
			})
			observer.observe(target)
			resize(...contentSize(target))
		},
		setBoard(next) {
			board = next
			redraw()
		},
		setBoardTheme: noop,
		setStoneStyle: noop,
		setOrientation(next) {
			you = next
			redraw()
		},
		updateStones(next) {
			stones = next
			redraw()
		},
		showPath(nextPath, nextHints) {
			path = nextPath
			hints = nextHints
			redraw()
		},
		async animate(steps: ReadonlyArray<AnimStep>) {
			// #28 plays each step over time. Until then every step jumps to its end state.
			for (const { path: p, captured } of steps) {
				const from = p[0]
				const to = p[p.length - 1]
				stones = stones
					.filter((st) => !captured.includes(st.point))
					.map((st) => (st.point === from && to ? { ...st, point: to } : st))
			}
			redraw()
		},
		pick(x, y) {
			const l = currentLayout()
			return l ? pick(l, x, y) : null
		},
		dispose() {
			observer?.disconnect()
			observer = canvas = ctx = null
		},
	}
}
