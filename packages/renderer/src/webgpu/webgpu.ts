import type { Backend } from "../renderer"
import { createGpuBackend } from "../shared/gpu-backend"
import type { GpuDriver, GpuLayer } from "../shared/gpu-backend"
import { createGpuLayer } from "./gpu"

/** Whether an adapter can be had. It never throws, and it works in a worker. It is not a device: `start` still throws if that fails. */
export const supportsWebGPU = async (): Promise<boolean> => {
	try {
		return Boolean(await navigator.gpu?.requestAdapter())
	} catch {
		return false
	}
}

const requestDevice = async () => {
	const adapter = await navigator.gpu?.requestAdapter()
	if (!adapter) {
		throw new Error("No WebGPU adapter")
	}
	return adapter.requestDevice()
}

export const webgpuDriver: GpuDriver = {
	zeroToOneDepth: true,
	start: async (canvas, hooks) => {
		// Device first: a canvas keeps the first context type it gets, so a failure here leaves it free for WebGL2.
		const first = await requestDevice()
		const context = canvas.getContext("webgpu")
		if (!context || !("configure" in context)) {
			first.destroy()
			throw new Error("The canvas cannot make a WebGPU context")
		}
		const format = navigator.gpu.getPreferredCanvasFormat()
		const configure = (device: GPUDevice) =>
			context.configure({ device, format, alphaMode: "premultiplied" })
		let layer: GpuLayer
		try {
			configure(first)
			layer = createGpuLayer(first, context, format, hooks.style())
		} catch (error) {
			context.unconfigure()
			first.destroy()
			throw error
		}
		let live = layer
		let current = first
		let stopped = false
		const watch = async (device: GPUDevice) => {
			const { reason } = await device.lost
			if (stopped || reason === "destroyed") {
				return
			}
			hooks.lost()
			let next: GPUDevice | null = null
			let rebuilt: GpuLayer
			try {
				next = await requestDevice()
				if (stopped) {
					next.destroy()
					return
				}
				configure(next)
				rebuilt = createGpuLayer(next, context, format, hooks.style())
			} catch {
				// shortcut: a failed rebuild leaves the host stopped on the lost frame, add a retry when it shows up in the field
				next?.destroy()
				return
			}
			current = next
			void watch(next)
			live.destroy() // the host does not; on a lost device this only drops our references
			live = rebuilt
			hooks.restored(live) // outside the try: a host redraw error must surface, not pass for a failed rebuild
		}
		void watch(first)
		return {
			layer,
			stop: () => {
				stopped = true
				current.destroy()
			},
		}
	},
}

export const createWebGPURenderer = (random?: () => number): Backend =>
	createGpuBackend(webgpuDriver, random)
