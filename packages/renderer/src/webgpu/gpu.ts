import { paintAtlas } from "../shared/atlas"
import { newCanvas } from "../shared/canvas"
import type { AnyCanvas } from "../shared/canvas"
import type { DrawArgs, GpuLayer } from "../shared/gpu-backend"
import { MAX_INSTANCES, STRIDE } from "../shared/instances"
import { lathe, STONE_PROFILE } from "../shared/lathe"
import { SUN } from "../shared/look"
import { STONE_STYLES } from "../shared/style"
import type { ResolvedStyle } from "../shared/style"
import { BOARD, SHADOW, STONE } from "./shaders"

const SEGMENTS = 32
const SAMPLES = 4
const DEPTH_FORMAT = "depth24plus"
const TEXTURE_FORMAT = "rgba8unorm" // not sRGB: WebGL2 uploads the same bytes unconverted
const FLOAT = 4

// The uniform floats, as shaders.ts lays them out.
const VIEW_PROJ = 0
const PARAMS = 16
const OFFSET = 20
const RING = 24
const SHADOW_YOU = 28
const SHADOW_OPPONENT = 32
const UNIFORM_FLOATS = 36

// The DOM lib types WebGPU but not its flag constants.
// Buffers are always copy destinations, so the flag is in each value.
const BUFFER = { VERTEX: 0x28, UNIFORM: 0x48 }
const TEXTURE_USAGE = { COPY_DST: 0x02, TEXTURE_BINDING: 0x04, RENDER_ATTACHMENT: 0x10 }

const rgb = (hex: string): [number, number, number] => {
	const n = Number.parseInt(hex.slice(1), 16)
	return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** WebGPU has no generateMipmap, so each level is the one above drawn at half size in 2D. */
const mipChain = (atlas: AnyCanvas): Array<AnyCanvas> => {
	const levels = [atlas]
	let [w, h] = [atlas.width, atlas.height]
	while (w > 1 || h > 1) {
		w = Math.max(1, w >> 1)
		h = Math.max(1, h >> 1)
		const level = newCanvas(w, h)
		const c = level.getContext("2d")
		const above = levels.at(-1)
		if (!c || !above) {
			throw new Error("Canvas 2D is not available")
		}
		c.imageSmoothingQuality = "high"
		c.drawImage(above, 0, 0, w, h)
		levels.push(level)
	}
	return levels
}

const BLEND: GPUBlendState = {
	color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
	alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
}

/** Every WebGPU object the renderer owns. Make a new one after the device is restored. */
export const createGpuLayer = (
	device: GPUDevice,
	context: GPUCanvasContext,
	format: GPUTextureFormat,
	style: ResolvedStyle,
): GpuLayer => {
	const undo: Array<() => void> = []
	const buffer = (size: number, usage: number, data?: Float32Array) => {
		const b = device.createBuffer({ size, usage })
		if (data) {
			device.queue.writeBuffer(b, 0, data)
		}
		undo.push(() => b.destroy())
		return b
	}
	const vertices = (data: Float32Array) => buffer(data.byteLength, BUFFER.VERTEX, data)

	const mesh = lathe(STONE_PROFILE, SEGMENTS)
	const meshVertices = mesh.positions.length / 3
	const positions = vertices(mesh.positions)
	const normals = vertices(mesh.normals)
	const corners = vertices(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]))
	const instanceBuffer = buffer(MAX_INSTANCES * STRIDE * FLOAT, BUFFER.VERTEX)
	const uniformData = new Float32Array(UNIFORM_FLOATS)
	const uniformBuffer = buffer(uniformData.byteLength, BUFFER.UNIFORM)
	uniformData.set([...rgb(SUN)], RING)

	/** One float buffer slot with its attribute at `shaderLocation`. */
	const perVertex = (shaderLocation: number, floats: 2 | 3): GPUVertexBufferLayout => ({
		arrayStride: floats * FLOAT,
		attributes: [{ format: floats === 2 ? "float32x2" : "float32x3", offset: 0, shaderLocation }],
	})
	const perInstance: GPUVertexBufferLayout = {
		arrayStride: STRIDE * FLOAT,
		stepMode: "instance",
		attributes: [
			{ format: "float32x4", offset: 0, shaderLocation: 2 },
			{ format: "float32x4", offset: 4 * FLOAT, shaderLocation: 3 },
		],
	}
	// The depth state is on every pipeline because one pass draws them all. Only the stones test and write it.
	const pipeline = (
		code: string,
		buffers: Array<GPUVertexBufferLayout>,
		topology: GPUPrimitiveTopology,
		depth: boolean,
	) => {
		const module = device.createShaderModule({ code })
		return device.createRenderPipeline({
			layout: "auto",
			vertex: { module, entryPoint: "vs", buffers },
			fragment: { module, entryPoint: "fs", targets: [{ format, blend: BLEND }] },
			primitive: { topology },
			depthStencil: {
				format: DEPTH_FORMAT,
				depthWriteEnabled: depth,
				depthCompare: depth ? "less-equal" : "always",
			},
			multisample: { count: SAMPLES },
		})
	}
	const stonePipeline = pipeline(
		STONE,
		[perVertex(0, 3), perVertex(1, 3), perInstance],
		"triangle-list",
		true,
	)
	const shadowPipeline = pipeline(SHADOW, [perVertex(0, 2), perInstance], "triangle-strip", false)
	const boardPipeline = pipeline(BOARD, [perVertex(0, 2)], "triangle-strip", false)

	const sampler = (mipmapFilter: GPUMipmapFilterMode) =>
		device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter })
	const uniformEntry: GPUBindGroupEntry = { binding: 0, resource: { buffer: uniformBuffer } }
	const shadowBindGroup = device.createBindGroup({
		layout: shadowPipeline.getBindGroupLayout(0),
		entries: [uniformEntry],
	})

	/** A texture the pipeline samples, with its bind group. It is remade when the source size changes. */
	const slot = (target: GPURenderPipeline, filter: GPUSampler) => {
		const make = (width: number, height: number, mips: number) => {
			const texture = device.createTexture({
				size: [width, height],
				mipLevelCount: mips,
				format: TEXTURE_FORMAT,
				usage:
					TEXTURE_USAGE.TEXTURE_BINDING | TEXTURE_USAGE.COPY_DST | TEXTURE_USAGE.RENDER_ATTACHMENT, // copyExternalImageToTexture needs it
			})
			const bindGroup = device.createBindGroup({
				layout: target.getBindGroupLayout(0),
				entries: [
					uniformEntry,
					{ binding: 1, resource: texture.createView() },
					{ binding: 2, resource: filter },
				],
			})
			return { texture, bindGroup }
		}
		let current = make(1, 1, 1) // transparent until the first upload
		undo.push(() => current.texture.destroy())
		return {
			bindGroup: () => current.bindGroup,
			/** `levels[0]` is the full size, each next one half. */
			upload: (levels: Array<AnyCanvas>) => {
				const [first] = levels
				if (!first) {
					return
				}
				if (current.texture.width !== first.width || current.texture.height !== first.height) {
					current.texture.destroy()
					current = make(first.width, first.height, levels.length)
				}
				const { texture } = current
				levels.forEach((source, mipLevel) => {
					device.queue.copyExternalImageToTexture(
						{ source },
						{ texture, mipLevel, premultipliedAlpha: true },
						[source.width, source.height],
					)
				})
			},
		}
	}
	// The atlas shrinks to a stone a few dozen pixels wide, so it gets mipmaps. The board and the overlay draw 1:1.
	const atlas = slot(stonePipeline, sampler("linear"))
	const board = slot(boardPipeline, sampler("nearest"))
	const overlay = slot(boardPipeline, sampler("nearest"))

	const setStyle = (next: ResolvedStyle) => {
		atlas.upload(mipChain(paintAtlas(next)))
		const paint = STONE_STYLES[next]
		uniformData.set(rgb(paint.shadow.you), SHADOW_YOU)
		uniformData.set(rgb(paint.shadow.opponent), SHADOW_OPPONENT)
		uniformData.set([paint.offset.x, paint.offset.y], OFFSET)
		uniformData[PARAMS + 1] = next === "paper" ? 1 : 0
	}
	setStyle(style)

	// The multisampled targets follow the canvas, which the host resizes. They are remade in `draw`.
	let targets: { color: GPUTexture; depth: GPUTexture } | null = null
	const ensureTargets = (width: number, height: number) => {
		if (targets?.color.width === width && targets.color.height === height) {
			return targets
		}
		targets?.color.destroy()
		targets?.depth.destroy()
		const make = (f: GPUTextureFormat) =>
			device.createTexture({
				size: [width, height],
				sampleCount: SAMPLES,
				format: f,
				usage: TEXTURE_USAGE.RENDER_ATTACHMENT,
			})
		targets = { color: make(format), depth: make(DEPTH_FORMAT) }
		return targets
	}
	undo.push(() => {
		targets?.color.destroy()
		targets?.depth.destroy()
		targets = null
	})

	const draw = ({ viewProj, size, overlay: withOverlay, base, instances, count }: DrawArgs) => {
		const frame = context.getCurrentTexture()
		const { color, depth } = ensureTargets(frame.width, frame.height)
		uniformData.set(viewProj, VIEW_PROJ)
		uniformData.set([base, uniformData[PARAMS + 1] ?? 0, size.width, size.height], PARAMS)
		device.queue.writeBuffer(uniformBuffer, 0, uniformData)
		if (count > 0) {
			device.queue.writeBuffer(instanceBuffer, 0, instances, 0, count * STRIDE)
		}

		const encoder = device.createCommandEncoder()
		const pass = encoder.beginRenderPass({
			colorAttachments: [
				{
					view: color.createView(),
					resolveTarget: frame.createView(),
					clearValue: { r: 0, g: 0, b: 0, a: 0 },
					loadOp: "clear",
					storeOp: "discard", // only the resolved image is kept
				},
			],
			depthStencilAttachment: {
				view: depth.createView(),
				depthClearValue: 1,
				depthLoadOp: "clear",
				depthStoreOp: "discard",
			},
		})
		const quad = (group: GPUBindGroup) => {
			pass.setPipeline(boardPipeline)
			pass.setBindGroup(0, group)
			pass.setVertexBuffer(0, corners)
			pass.draw(4)
		}
		quad(board.bindGroup())
		if (count > 0) {
			pass.setPipeline(shadowPipeline)
			pass.setBindGroup(0, shadowBindGroup)
			pass.setVertexBuffer(0, corners)
			pass.setVertexBuffer(1, instanceBuffer)
			pass.draw(4, count)

			pass.setPipeline(stonePipeline)
			pass.setBindGroup(0, atlas.bindGroup())
			pass.setVertexBuffer(0, positions)
			pass.setVertexBuffer(1, normals)
			pass.setVertexBuffer(2, instanceBuffer)
			pass.draw(meshVertices, count)
		}
		if (withOverlay) {
			quad(overlay.bindGroup())
		}
		pass.end()
		device.queue.submit([encoder.finish()])
	}

	return {
		setStyle,
		uploadBoard: (source) => board.upload([source]),
		uploadOverlay: (source) => overlay.upload([source]),
		draw,
		destroy: () => {
			for (const fn of undo.splice(0)) {
				fn()
			}
		},
	}
}
