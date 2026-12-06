import type { AnyCanvas } from "../shared/canvas"
import { newCanvas } from "../shared/canvas"
import { createGpuBackend } from "../shared/gpu-backend"
import type { GpuDriver } from "../shared/gpu-backend"
import { createGpu } from "./gpu"

/** Whether a WebGL2 context can be made. It probes a throwaway canvas, because a canvas keeps the first context type it gets. */
export const supportsWebGL2 = (): boolean => {
	try {
		const probe = newCanvas().getContext("webgl2")
		probe?.getExtension("WEBGL_lose_context")?.loseContext() // frees the context slot at once
		return probe !== null
	} catch {
		return false
	}
}

export const webgl2Driver: GpuDriver = {
	zeroToOneDepth: false,
	async start(canvas: AnyCanvas, hooks) {
		const gl = canvas.getContext("webgl2", { antialias: true })
		if (!gl) {
			throw new Error("WebGL2 is not available")
		}
		const layer = createGpu(gl, hooks.style())
		// The browser may restore the context only when the default action of the loss event is cancelled.
		const onLost = (event: Event) => {
			event.preventDefault()
			hooks.lost()
		}
		const onRestored = () => hooks.restored(createGpu(gl, hooks.style())) // every GL object died with the context
		canvas.addEventListener("webglcontextlost", onLost)
		canvas.addEventListener("webglcontextrestored", onRestored)
		return {
			layer,
			stop: () => {
				canvas.removeEventListener("webglcontextlost", onLost)
				canvas.removeEventListener("webglcontextrestored", onRestored)
			},
		}
	},
}

export const createWebGL2Renderer = (random?: () => number) =>
	createGpuBackend(webgl2Driver, random)
