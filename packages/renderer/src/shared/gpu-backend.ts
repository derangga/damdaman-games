import type { Backend, BoardData, Seat } from "../renderer"
import { createBoardArt } from "../canvas2d/board-art"
import { drawHints, drawPath } from "../canvas2d/draw"
import { newCanvas } from "./canvas"
import type { AnyCanvas, Ctx2D } from "./canvas"
import { camera } from "./camera"
import type { Camera } from "./camera"
import { MAX_INSTANCES, STRIDE, writeInstances } from "./instances"
import { layout } from "./layout"
import type { Layout } from "./layout"
import { STONE_R } from "./look"
import { createLookState } from "./look-state"
import { depthZeroToOne } from "./mat4"
import type { Mat4 } from "./mat4"
import { createPlayback } from "./playback"
import { rayPick } from "./ray"
import type { ResolvedStyle } from "./style"

export type DrawArgs = {
	/** Already in the driver's clip-depth convention. */
	viewProj: Mat4
	size: { width: number; height: number }
	overlay: boolean
	base: number
	instances: Float32Array
	count: number
}

/** Make a new one after the device or context is restored. */
export type GpuLayer = {
	setStyle(style: ResolvedStyle): void
	uploadBoard(source: AnyCanvas): void
	uploadOverlay(source: AnyCanvas): void
	draw(args: DrawArgs): void
	destroy(): void
}

export type GpuHooks = {
	style(): ResolvedStyle
	lost(): void
	restored(layer: GpuLayer): void
}

export type GpuDriver = {
	/** WebGPU clips z to 0..1, WebGL2 to -1..1. */
	zeroToOneDepth: boolean
	/** Throws on failure, leaving the canvas's context untaken where it can, so another backend can use it. */
	start(canvas: AnyCanvas, hooks: GpuHooks): Promise<{ layer: GpuLayer; stop: () => void }>
}

export const createGpuBackend = (
	driver: GpuDriver,
	random: () => number = Math.random,
): Backend => {
	let canvas: AnyCanvas | null = null
	let layer: GpuLayer | null = null
	let stop: (() => void) | null = null
	let paper: AnyCanvas | null = null
	let overlay: AnyCanvas | null = null
	let size = { width: 0, height: 0 }
	let cam: Camera | null = null
	let drawProj: Mat4 | null = null
	let lay: Layout | null = null
	let painted = -1
	let paintedFade = -1
	let stale = true
	let lost = false
	let starts = 0 // bumped by every init and teardown, so an overtaken init can tell
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B"
	let reduced = false
	const look = createLookState(random)
	const art = createBoardArt()
	// Reused every frame, so drawing allocates nothing but what `sample` returns.
	const instances = new Float32Array(MAX_INSTANCES * STRIDE)

	const relayout = () => {
		lay = board.points.length && size.width && size.height ? layout(board, size, you) : null
		stale = true
	}

	const paint = (c: AnyCanvas, draw: (ctx: Ctx2D, l: Layout) => void) => {
		const ctx = c.getContext("2d")
		if (!ctx || !lay) {
			return
		}
		ctx.setTransform(1, 0, 0, 1, 0, 0)
		ctx.clearRect(0, 0, c.width, c.height)
		const dpr = c.width / size.width
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
		draw(ctx, lay)
	}

	const redraw = (now = performance.now()) => {
		if (!layer || !lay || !drawProj || !paper || !overlay || lost) {
			return
		}
		const scene = playback.scene(now, lay.scale * STONE_R)
		const fade = look.board(now)
		if (stale || scene.version !== painted || fade.t !== paintedFade) {
			paint(paper, (ctx, l) => {
				art(ctx, l, board, fade)
				drawPath(ctx, l, scene.path)
			})
			layer.uploadBoard(paper)
			paint(overlay, (ctx, l) => {
				drawHints(ctx, l, scene.hints, new Set(scene.stones.map((st) => st.point)))
			})
			layer.uploadOverlay(overlay)
			painted = scene.version
			paintedFade = fade.t
			stale = false
		}
		layer.draw({
			viewProj: drawProj,
			size,
			overlay: !scene.mover && scene.hints.length > 0,
			base: lay.scale * STONE_R,
			instances,
			count: writeInstances(instances, lay, you, scene.stones, scene.fx, scene.mover),
		})
	}
	const playback = createPlayback({
		draw: redraw,
		playable: () => layer !== null && !lost,
		animating: look.fading,
	})

	/** With no live layer there is nothing to paint: a new layer paints the style itself. */
	const repaintStones = () => {
		if (layer && !lost) {
			layer.setStyle(look.style())
		}
	}

	const hooks = {
		style: () => look.style(),
		lost: () => {
			lost = true
			playback.stop(true)
		},
		restored: (next: GpuLayer) => {
			layer = next // everything the old layer held died with the device
			lost = false
			stale = true
			redraw()
			playback.resume()
		},
	}

	const teardown = () => {
		starts++
		playback.stop(false)
		stop?.()
		layer?.destroy()
		canvas = layer = stop = paper = overlay = null
		lost = false
	}

	return {
		async init(target) {
			teardown()
			const mine = starts
			const started = await driver.start(target, hooks)
			if (mine !== starts) {
				started.stop()
				started.layer.destroy()
				return
			}
			canvas = target
			layer = started.layer
			stop = started.stop
			paper = newCanvas()
			overlay = newCanvas()
		},
		resize(width, height, dpr) {
			if (!canvas || !paper || !overlay) {
				return
			}
			size = { width, height }
			canvas.width = paper.width = overlay.width = Math.round(width * dpr)
			canvas.height = paper.height = overlay.height = Math.round(height * dpr)
			cam = width > 0 && height > 0 ? camera(size) : null
			drawProj =
				cam && driver.zeroToOneDepth ? depthZeroToOne(cam.viewProj) : (cam?.viewProj ?? null)
			relayout()
			redraw()
		},
		setBoard(next) {
			board = next
			relayout()
			if (look.newMatch()) {
				repaintStones()
			}
			redraw()
		},
		setBoardTheme(theme) {
			const now = performance.now()
			if (look.setTheme(theme, now, reduced || !layer || lost)) {
				stale = true // an instant change leaves the fade at 1, so repaint the board
				redraw(now)
				playback.wake()
			}
		},
		setStoneStyle(style) {
			if (look.setStyle(style)) {
				repaintStones()
			}
			redraw()
		},
		setReducedMotion(on) {
			reduced = on
			playback.setReducedMotion(on)
		},
		setOrientation(next) {
			you = next
			relayout()
			redraw()
		},
		updateStones: playback.updateStones,
		showPath: playback.showPath,
		animate: playback.animate,
		pick(x, y) {
			return Promise.resolve(lay && cam ? rayPick(cam.invViewProj, lay, x, y, size) : null)
		},
		dispose: teardown,
	}
}
