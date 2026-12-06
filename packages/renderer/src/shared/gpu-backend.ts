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
	/** Draw the overlay texture over the stones. */
	overlay: boolean
	/** The stone radius at scale 1, in CSS pixels. */
	base: number
	instances: Float32Array
	count: number
}

/** Every GPU object of one API for one canvas. Make a new one after the device or context is restored. */
export type GpuLayer = {
	/** Paints the stone atlas again in `style`, and sets the shadow and the shading to match. */
	setStyle(style: ResolvedStyle): void
	/** The board canvas becomes the board texture, drawn under the stones. */
	uploadBoard(source: AnyCanvas): void
	/** The hints canvas becomes the overlay texture, drawn over the stones. */
	uploadOverlay(source: AnyCanvas): void
	/** One frame: the board quad, the shadow discs and the stones, then the overlay quad. */
	draw(args: DrawArgs): void
	destroy(): void
}

export type GpuHooks = {
	/** The style now, for a layer rebuilt after a loss. */
	style(): ResolvedStyle
	/** The GPU is gone: the host stops drawing and settles a pending animate. */
	lost(): void
	/** A new layer is ready: the host marks everything stale, redraws and resumes playback. */
	restored(layer: GpuLayer): void
}

export type GpuDriver = {
	/** True for WebGPU, whose clip z runs 0 to 1. False for WebGL2, whose clip z runs -1 to 1. */
	zeroToOneDepth: boolean
	/** Makes the first layer on the canvas, or throws, leaving the canvas's context untaken where it can. `stop` removes the loss watching. */
	start(canvas: AnyCanvas, hooks: GpuHooks): Promise<{ layer: GpuLayer; stop: () => void }>
}

/**
 * The same picture as Canvas 2D from a top-down camera: the board and the path are a Canvas 2D drawing on a textured
 * quad, the stones are one instanced draw of a lathe mesh and their shadows another, and the hints are a second
 * Canvas 2D drawing over the stones. It draws on demand, like Canvas 2D. Everything that is not the GPU API lives
 * here, and the driver supplies the layer. `random` picks Glossy or Paper for a Random style, once per `setBoard`.
 * Tests pass a fixed one.
 */
export const createGpuBackend = (
	driver: GpuDriver,
	random: () => number = Math.random,
): Backend => {
	let canvas: AnyCanvas | null = null
	let layer: GpuLayer | null = null
	let stop: (() => void) | null = null
	let paper: AnyCanvas | null = null // the board and the path, drawn in 2D then uploaded
	let overlay: AnyCanvas | null = null // the hints, drawn over the stones
	let size = { width: 0, height: 0 }
	let cam: Camera | null = null
	let drawProj: Mat4 | null = null // the camera in the driver's depth convention
	let lay: Layout | null = null
	let painted = -1 // the playback version the 2D canvases show
	let paintedFade = -1 // the board crossfade progress they show
	let stale = true // the layout or the GPU objects changed, so they must be painted again
	let lost = false
	let starts = 0 // bumped by every init and teardown, so an init that was overtaken can tell
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B" // unflipped until the match says otherwise
	let reduced = false
	// The player's own choices and the textured boards. Each renderer has its own, so two screens never share them.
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
			// Like Canvas 2D, the hints are over the stones and are not drawn while a step runs.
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

	/** The atlas is painted in one style at a time. Before `init`, and while the GPU is lost, the layer paints it when it is made. */
	const repaintStones = () => {
		if (layer && !lost) {
			layer.setStyle(look.style())
		}
	}

	const hooks = {
		style: () => look.style(),
		lost: () => {
			lost = true
			playback.stop(true) // the loop stops and a pending animate() resolves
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
				// dispose or another init ran while the driver was starting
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
				stale = true // an instant change leaves the fade at 1, so the board must be painted again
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
