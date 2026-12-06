import type { BoardData, Renderer, Seat } from "../renderer"
import { layout, pick, toScreen } from "../shared/layout"
import type { Layout } from "../shared/layout"
import { STONE_R } from "../shared/look"
import { contentSize, createPlayback } from "../shared/playback"
import { HOP_PEAK } from "../shared/timeline"
import { drawBoard, drawHints, drawPath, drawStone, drawStones } from "./draw"

// Only the Toy board and Glossy stones exist so far, so the theme and style are accepted and ignored.
const noop = () => {}

export const createCanvas2DRenderer = (): Renderer => {
	let canvas: HTMLCanvasElement | null = null
	let ctx: CanvasRenderingContext2D | null = null
	let observer: ResizeObserver | null = null
	let size = { width: 0, height: 0 }
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B" // unflipped until the match says otherwise

	const currentLayout = (): Layout | null =>
		board.points.length && size.width && size.height ? layout(board, size, you) : null

	const redraw = (now = performance.now()) => {
		const l = currentLayout()
		if (!ctx || !l) {
			return
		}
		// Reset the transform each time so the buffer is cleared in device pixels.
		ctx.setTransform(1, 0, 0, 1, 0, 0)
		ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
		const dpr = ctx.canvas.width / size.width
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		const { stones, path, hints, fx, mover: moving } = playback.scene(now, l.scale * STONE_R)
		drawBoard(ctx, l, board)
		drawPath(ctx, l, path)
		if (!moving) {
			drawStones(ctx, l, stones, you, fx)
			return drawHints(ctx, l, hints, new Set(stones.map((st) => st.point))) // over the stones, so a stone that can move shows its ring
		}

		drawStones(ctx, l, stones, you, fx, moving.point)
		const mover = stones.find((st) => st.point === moving.point)
		for (const m of moving.draws) {
			const a = toScreen(l, m.point)
			const b = m.to ? toScreen(l, m.to) : a
			if (!mover || !a || !b) {
				continue
			}
			const at = { x: a.x + (b.x - a.x) * m.u, y: a.y + (b.y - a.y) * m.u }
			drawStone(ctx, l, mover, at, you, {
				alpha: m.alpha,
				scale: m.scale,
				rise: m.arc * HOP_PEAK * l.scale,
			})
		}
	}
	const playback = createPlayback({ draw: redraw })

	// shortcut: reads devicePixelRatio per resize, so a zoom that keeps the CSS size stays blurry until the next resize.
	const resize = (width: number, height: number) => {
		if (!canvas) {
			return
		}
		size = { width, height }
		const dpr = window.devicePixelRatio || 1
		canvas.width = Math.round(width * dpr)
		canvas.height = Math.round(height * dpr)
		redraw()
	}

	return {
		async init(target) {
			// A DOM class check on a canvas from this window, so the cross-realm problem the rule guards against cannot occur.
			// oxlint-disable-next-line @nkzw/no-instanceof
			if (!(target instanceof HTMLCanvasElement)) {
				throw new Error("The Canvas 2D renderer needs an HTMLCanvasElement")
			}
			observer?.disconnect()
			canvas = target
			ctx = target.getContext("2d")
			if (!ctx) {
				throw new Error("Canvas 2D is not available")
			}
			observer = new ResizeObserver((entries) => {
				const rect = entries.at(-1)?.contentRect
				if (rect) {
					resize(rect.width, rect.height)
				}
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
		setReducedMotion: playback.setReducedMotion,
		setOrientation(next) {
			you = next
			redraw()
		},
		updateStones: playback.updateStones,
		showPath: playback.showPath,
		animate: playback.animate,
		pick(x, y) {
			const l = currentLayout()
			return l ? pick(l, x, y) : null
		},
		dispose() {
			playback.stop(false)
			observer?.disconnect()
			observer = canvas = ctx = null
		},
	}
}
