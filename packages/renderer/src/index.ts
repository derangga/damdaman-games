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
import type { BoardTheme, Renderer, StoneStyle } from "./renderer"
import { createCanvas2DRenderer } from "./canvas2d/canvas2d"
import { observeSize } from "./shared/observe"
import { startBackend } from "./shared/start-backend"
import { createWebGL2Renderer } from "./webgl2/webgl2"
import { createWebGPURenderer, supportsWebGPU } from "./webgpu/webgpu"
import { createWorkerRenderer } from "./worker/worker-renderer"

export {
	createCanvas2DRenderer,
	createWebGL2Renderer,
	createWebGPURenderer,
	createWorkerRenderer,
	supportsWebGPU,
}
export type { WorkerRenderer } from "./worker/worker-renderer"
export { layout, pick, toScreen } from "./shared/layout"
export type { Layout } from "./shared/layout"
export { THEME_IDS, THEMES } from "./shared/themes"
export type { ThemeSpec } from "./shared/themes"
export { MS, plan } from "./shared/timeline"
export type { Plan, Segment } from "./shared/timeline"

const isElement = (canvas: HTMLCanvasElement | OffscreenCanvas): canvas is HTMLCanvasElement =>
	"getBoundingClientRect" in canvas

// Call `init` first: until then only the theme and the style are kept. The backend is chosen there, before the
// canvas gets a context, and draws in a worker where it can, so a busy main thread drops no frames.
export const createRenderer = (): Renderer => {
	let backend: Renderer | null = null
	let stopObserving: (() => void) | null = null
	let attempt = 0
	let theme: BoardTheme = "toy"
	let style: StoneStyle = "glossy"
	const stop = () => {
		attempt++
		stopObserving?.()
		stopObserving = null
		backend?.dispose()
		backend = null
	}
	return {
		async init(canvas) {
			stop()
			const mine = attempt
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
			const main = await startBackend(canvas, theme, style)
			if (mine !== attempt) {
				return main.dispose() // `dispose` or a newer `init` came while this one was starting
			}
			backend = main
			main.setBoardTheme(theme) // a change made while it started; the same value is a no-op
			main.setStoneStyle(style)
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
