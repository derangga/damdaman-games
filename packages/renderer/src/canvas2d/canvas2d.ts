import type { Backend, BoardData, Seat } from "../renderer"
import type { AnyCanvas, Ctx2D } from "../shared/canvas"
import { layout, pick, toScreen } from "../shared/layout"
import type { Layout } from "../shared/layout"
import { STONE_R } from "../shared/look"
import { createLookState } from "../shared/look-state"
import { createPlayback } from "../shared/playback"
import { HOP_PEAK } from "../shared/timeline"
import { createBoardArt } from "./board-art"
import { drawHints, drawPath, drawStone, drawStones } from "./draw"

/** `random` picks Glossy or Paper for a Random style, once per `setBoard`. Tests pass a fixed one. */
export const createCanvas2DRenderer = (random: () => number = Math.random): Backend => {
	let canvas: AnyCanvas | null = null
	let ctx: Ctx2D | null = null
	let size = { width: 0, height: 0 }
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B" // unflipped until the match says otherwise
	let reduced = false
	// The player's own choices and the textured boards. Each renderer has its own, so two screens never share them.
	const look = createLookState(random)
	const art = createBoardArt()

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
		art(ctx, l, board, look.board(now))
		drawPath(ctx, l, path)
		const style = look.style()
		if (!moving) {
			drawStones(ctx, l, stones, you, fx, null, style)
			return drawHints(ctx, l, hints, new Set(stones.map((st) => st.point))) // over the stones, so a stone that can move shows its ring
		}

		drawStones(ctx, l, stones, you, fx, moving.point, style)
		const mover = stones.find((st) => st.point === moving.point)
		for (const m of moving.draws) {
			const a = toScreen(l, m.point)
			const b = m.to ? toScreen(l, m.to) : a
			if (!mover || !a || !b) {
				continue
			}
			const at = { x: a.x + (b.x - a.x) * m.u, y: a.y + (b.y - a.y) * m.u }
			drawStone(
				ctx,
				l,
				mover,
				at,
				you,
				{ alpha: m.alpha, scale: m.scale, rise: m.arc * HOP_PEAK * l.scale },
				style,
			)
		}
	}
	const playback = createPlayback({ draw: redraw, animating: look.fading })

	return {
		async init(target) {
			canvas = target
			ctx = target.getContext("2d")
			if (!ctx) {
				throw new Error("Canvas 2D is not available")
			}
		},
		resize(width, height, dpr) {
			if (!canvas) {
				return
			}
			size = { width, height }
			canvas.width = Math.round(width * dpr)
			canvas.height = Math.round(height * dpr)
			redraw()
		},
		setBoard(next) {
			board = next
			look.newMatch()
			redraw()
		},
		setBoardTheme(theme) {
			const now = performance.now()
			if (look.setTheme(theme, now, reduced || !ctx)) {
				redraw(now)
				playback.wake()
			}
		},
		setStoneStyle(style) {
			look.setStyle(style)
			redraw()
		},
		setReducedMotion(on) {
			reduced = on
			playback.setReducedMotion(on)
		},
		setOrientation(next) {
			you = next
			redraw()
		},
		updateStones: playback.updateStones,
		showPath: playback.showPath,
		animate: playback.animate,
		pick(x, y) {
			const l = currentLayout()
			return Promise.resolve(l ? pick(l, x, y) : null)
		},
		dispose() {
			playback.stop(false)
			canvas = ctx = null
		},
	}
}
