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
import type { Renderer } from "./renderer"
import { createCanvas2DRenderer } from "./canvas2d/canvas2d"
import { createWebGL2Renderer, supportsWebGL2 } from "./webgl2/webgl2"

export { createCanvas2DRenderer, createWebGL2Renderer }
export { layout, pick, toScreen } from "./shared/layout"
export type { Layout } from "./shared/layout"
export { MS, plan } from "./shared/timeline"
export type { Plan, Segment } from "./shared/timeline"

/**
 * The WebGL2 backend when the browser can make a context, else Canvas 2D. The choice is made in `init`, before the
 * canvas gets a context of either kind. Call `init` first: the other methods do nothing before it.
 */
export const createRenderer = (): Renderer => {
	let backend: Renderer | null = null
	return {
		async init(canvas) {
			backend?.dispose()
			backend = supportsWebGL2() ? createWebGL2Renderer() : createCanvas2DRenderer()
			await backend.init(canvas)
		},
		setBoard: (board) => backend?.setBoard(board),
		setBoardTheme: (theme) => backend?.setBoardTheme(theme),
		setStoneStyle: (style) => backend?.setStoneStyle(style),
		setReducedMotion: (on) => backend?.setReducedMotion(on),
		setOrientation: (you) => backend?.setOrientation(you),
		updateStones: (stones) => backend?.updateStones(stones),
		showPath: (path, hints) => backend?.showPath(path, hints),
		animate: (steps) => backend?.animate(steps) ?? Promise.resolve(),
		pick: (x, y) => backend?.pick(x, y) ?? null,
		dispose() {
			backend?.dispose()
			backend = null
		},
	}
}
