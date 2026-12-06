import { createCanvas2DRenderer } from "../canvas2d/canvas2d"
import type { Backend, BoardTheme, StoneStyle } from "../renderer"
import { createWebGL2Renderer, supportsWebGL2 } from "../webgl2/webgl2"
import { createWebGPURenderer, supportsWebGPU } from "../webgpu/webgpu"
import type { AnyCanvas } from "./canvas"

export type Maker = () => Backend

/** WebGPU when a device can be had, then WebGL2 when a context can be made, and Canvas 2D always last. */
export const defaultMakers = async (): Promise<ReadonlyArray<Maker>> => [
	...((await supportsWebGPU()) ? [createWebGPURenderer] : []),
	...(supportsWebGL2() ? [createWebGL2Renderer] : []),
	createCanvas2DRenderer,
]

/**
 * Starts the first backend that inits on the canvas. A backend that fails must leave the canvas's context untaken,
 * or the next one cannot get its own kind; the WebGPU driver does so by probing a device before it takes the context.
 */
export const startBackend = async (
	canvas: AnyCanvas,
	theme: BoardTheme,
	style: StoneStyle,
	makers?: ReadonlyArray<Maker>,
): Promise<Backend> => {
	let failure = new Error("No renderer could start")
	for (const make of makers ?? (await defaultMakers())) {
		let next: Backend | null = null
		try {
			next = make()
			next.setBoardTheme(theme) // before `init`, so the first picture is not a fade
			next.setStoneStyle(style)
			await next.init(canvas)
			return next
		} catch (error) {
			next?.dispose()
			failure = error instanceof Error ? error : new Error(String(error))
		}
	}
	throw failure
}
