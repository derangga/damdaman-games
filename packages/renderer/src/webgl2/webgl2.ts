import type { BoardData, Renderer, Seat } from "../renderer"
import { drawBoard, drawHints, drawPath } from "../canvas2d/draw"
import { camera } from "../shared/camera"
import type { Camera } from "../shared/camera"
import { MAX_INSTANCES, STRIDE, writeInstances } from "../shared/instances"
import { layout } from "../shared/layout"
import type { Layout } from "../shared/layout"
import { STONE_R } from "../shared/look"
import { contentSize, createPlayback } from "../shared/playback"
import { rayPick } from "../shared/ray"
import { createGpu } from "./gpu"
import type { Gpu } from "./gpu"

/** Whether a WebGL2 context can be made. It probes a throwaway canvas, because a canvas keeps the first context type it gets. */
export const supportsWebGL2 = (): boolean => {
	try {
		const probe = document.createElement("canvas").getContext("webgl2")
		probe?.getExtension("WEBGL_lose_context")?.loseContext() // frees the context slot at once
		return probe !== null
	} catch {
		return false
	}
}

const noop = () => {}

/**
 * The same picture as Canvas 2D from a top-down camera: the board and the path are a Canvas 2D drawing on a textured
 * quad, the stones are one instanced draw of a lathe mesh and their shadows another, and the hints are a second
 * Canvas 2D drawing over the stones. It draws on demand, like Canvas 2D.
 */
export const createWebGL2Renderer = (): Renderer => {
	let canvas: HTMLCanvasElement | null = null
	let gl: WebGL2RenderingContext | null = null
	let gpu: Gpu | null = null
	let paper: HTMLCanvasElement | null = null // the board and the path, drawn in 2D then uploaded
	let overlay: HTMLCanvasElement | null = null // the hints, drawn over the stones
	let observer: ResizeObserver | null = null
	let size = { width: 0, height: 0 }
	let cam: Camera | null = null
	let lay: Layout | null = null
	let painted = -1 // the playback version the 2D canvases show
	let stale = true // the layout or the GL objects changed, so they must be painted again
	let lost = false
	let board: BoardData = { points: [], lines: [] }
	let you: Seat = "B" // unflipped until the match says otherwise
	// Reused every frame, so drawing allocates nothing but what `sample` returns.
	const instances = new Float32Array(MAX_INSTANCES * STRIDE)

	const relayout = () => {
		lay = board.points.length && size.width && size.height ? layout(board, size, you) : null
		stale = true
	}

	const paint = (
		c: HTMLCanvasElement,
		draw: (ctx: CanvasRenderingContext2D, l: Layout) => void,
	) => {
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
		if (!gpu || !lay || !cam || !paper || !overlay || lost) {
			return
		}
		const scene = playback.scene(now, lay.scale * STONE_R)
		if (stale || scene.version !== painted) {
			paint(paper, (ctx, l) => {
				drawBoard(ctx, l, board)
				drawPath(ctx, l, scene.path)
			})
			gpu.uploadBoard(paper)
			paint(overlay, (ctx, l) => {
				drawHints(ctx, l, scene.hints, new Set(scene.stones.map((st) => st.point)))
			})
			gpu.uploadOverlay(overlay)
			painted = scene.version
			stale = false
		}
		gpu.draw({
			viewProj: cam.viewProj,
			size,
			// Like Canvas 2D, the hints are over the stones and are not drawn while a step runs.
			overlay: !scene.mover && scene.hints.length > 0,
			base: lay.scale * STONE_R,
			instances,
			count: writeInstances(instances, lay, you, scene.stones, scene.fx, scene.mover),
		})
	}
	const playback = createPlayback({ draw: redraw, playable: () => gpu !== null && !lost })

	// shortcut: reads devicePixelRatio per resize, so a zoom that keeps the CSS size stays blurry until the next resize.
	const resize = (width: number, height: number) => {
		if (!canvas || !paper || !overlay) {
			return
		}
		size = { width, height }
		const dpr = window.devicePixelRatio || 1
		canvas.width = paper.width = overlay.width = Math.round(width * dpr)
		canvas.height = paper.height = overlay.height = Math.round(height * dpr)
		cam = width > 0 && height > 0 ? camera(size) : null
		relayout()
		redraw()
	}

	// The browser may restore the context only when the default action of the loss event is cancelled.
	const onLost = (event: Event) => {
		event.preventDefault()
		lost = true
		playback.stop(true) // the loop stops and a pending animate() resolves
	}
	const onRestored = () => {
		if (!gl) {
			return
		}
		gpu = createGpu(gl) // every GL object died with the context
		lost = false
		stale = true
		redraw()
		playback.resume()
	}

	const teardown = () => {
		playback.stop(false)
		observer?.disconnect()
		canvas?.removeEventListener("webglcontextlost", onLost)
		canvas?.removeEventListener("webglcontextrestored", onRestored)
		gpu?.destroy()
		observer = canvas = gl = gpu = paper = overlay = null
		lost = false
	}

	return {
		async init(target) {
			if (!("clientWidth" in target)) {
				throw new Error("The WebGL2 renderer needs an HTMLCanvasElement")
			}
			teardown()
			const context = target.getContext("webgl2", { antialias: true })
			if (!context) {
				throw new Error("WebGL2 is not available")
			}
			canvas = target
			gl = context
			paper = document.createElement("canvas")
			overlay = document.createElement("canvas")
			try {
				gpu = createGpu(context)
			} catch (error) {
				teardown()
				throw error
			}
			target.addEventListener("webglcontextlost", onLost)
			target.addEventListener("webglcontextrestored", onRestored)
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
			relayout()
			redraw()
		},
		// Only the Toy board and Glossy stones exist so far, so the theme and style are accepted and ignored.
		setBoardTheme: noop,
		setStoneStyle: noop,
		setReducedMotion: playback.setReducedMotion,
		setOrientation(next) {
			you = next
			relayout()
			redraw()
		},
		updateStones: playback.updateStones,
		showPath: playback.showPath,
		animate: playback.animate,
		pick(x, y) {
			return lay && cam ? rayPick(cam.invViewProj, lay, x, y, size) : null
		},
		dispose: teardown,
	}
}
