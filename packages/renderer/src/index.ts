export type {
	AnimStep,
	BoardData,
	BoardTheme,
	PointId,
	Renderer,
	Seat,
	StoneInstance,
	StoneStyle,
} from "./renderer"
import type { Backend, BoardTheme, Renderer, StoneStyle } from "./renderer"
import { createCanvas2DRenderer } from "./canvas2d/canvas2d"
import { observeSize } from "./shared/observe"
import { createWebGL2Renderer, supportsWebGL2 } from "./webgl2/webgl2"
import { createWorkerRenderer } from "./worker/worker-renderer"

export { createCanvas2DRenderer, createWebGL2Renderer, createWorkerRenderer }
export type { WorkerRenderer } from "./worker/worker-renderer"
export { layout, pick, toScreen } from "./shared/layout"
export type { Layout } from "./shared/layout"
export { THEME_IDS, THEMES } from "./shared/themes"
export type { ThemeSpec } from "./shared/themes"
export { MS, plan } from "./shared/timeline"
export type { Plan, Segment } from "./shared/timeline"

const isElement = (canvas: HTMLCanvasElement | OffscreenCanvas): canvas is HTMLCanvasElement =>
	"getBoundingClientRect" in canvas // an OffscreenCanvas is not in the DOM

/**
 * Draws in a dedicated worker when the canvas can hand over its control and the browser has workers, so a busy main
 * thread does not drop board frames. Inside the worker the choice is WebGL2 when a context can be made, else Canvas 2D.
 * Otherwise it draws on the main thread with the same choice, and sizes the backend from the canvas's CSS box.
 * The choice is made in `init`, before the canvas gets a context of either kind. Call `init` first: the other methods
 * do nothing before it, except the theme and the style, which wait for it.
 */
export const createRenderer = (): Renderer => {
	let backend: Renderer | null = null
	let stopObserving: (() => void) | null = null
	let theme: BoardTheme = "toy"
	let style: StoneStyle = "glossy"
	const stop = () => {
		stopObserving?.()
		stopObserving = null
		backend?.dispose()
		backend = null
	}
	return {
		async init(canvas) {
			stop()
			if (
				isElement(canvas) &&
				"transferControlToOffscreen" in canvas &&
				typeof Worker !== "undefined"
			) {
				const worker = createWorkerRenderer()
				backend = worker
				worker.setBoardTheme(theme) // they travel with `init`, so the first picture is not a fade
				worker.setStoneStyle(style)
				return worker.init(canvas)
			}
			const main: Backend = supportsWebGL2() ? createWebGL2Renderer() : createCanvas2DRenderer()
			backend = main
			main.setBoardTheme(theme)
			main.setStoneStyle(style)
			await main.init(canvas)
			if (isElement(canvas)) {
				stopObserving = observeSize(canvas, (width, height, dpr) => main.resize(width, height, dpr))
			}
		},
		setBoard: (board) => backend?.setBoard(board),
		setBoardTheme(next) {
			theme = next
			backend?.setBoardTheme(next)
		},
		setStoneStyle(next) {
			style = next
			backend?.setStoneStyle(next)
		},
		setReducedMotion: (on) => backend?.setReducedMotion(on),
		setOrientation: (you) => backend?.setOrientation(you),
		updateStones: (stones) => backend?.updateStones(stones),
		showPath: (path, hints) => backend?.showPath(path, hints),
		animate: (steps) => backend?.animate(steps) ?? Promise.resolve(),
		pick: (x, y) => backend?.pick(x, y) ?? Promise.resolve(null),
		dispose: stop,
	}
}
