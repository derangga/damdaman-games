import { drawStone } from "../canvas2d/draw"
import { newCanvas } from "../shared/canvas"
import type { AnyCanvas } from "../shared/canvas"
import type { Layout } from "../shared/layout"
import { STONE_R, SUN, TILES, tileLook } from "../shared/look"
import { STONE_STYLES } from "../shared/style"
import type { ResolvedStyle } from "../shared/style"
import { lathe, STONE_PROFILE } from "../shared/lathe"
import type { Mat4 } from "../shared/mat4"
import { MAX_INSTANCES, STRIDE } from "../shared/instances"
import { BOARD_FRAG, BOARD_VERT, SHADOW_FRAG, SHADOW_VERT, STONE_FRAG, STONE_VERT } from "./shaders"

const TILE = 192 // pixels per cell of the look atlas
const SEGMENTS = 32

const rgb = (hex: string): [number, number, number] => {
	const n = Number.parseInt(hex.slice(1), 16)
	return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** The stone seen from above in each look, painted by the Canvas 2D `drawStone`: you, opponent, you king, opponent king. */
const paintAtlas = (style: ResolvedStyle): AnyCanvas => {
	const atlas = newCanvas(TILE * 2, TILE * 2)
	const c = atlas.getContext("2d")
	if (!c) {
		throw new Error("Canvas 2D is not available")
	}
	const base = TILE * 0.47
	// drawStone reads only the scale of a layout.
	const l: Layout = {
		scale: base / STONE_R,
		positions: new Map(),
		frame: { x: 0, y: 0, w: 0, h: 0, radius: 0, depth: 0 },
		triangles: [],
	}
	for (let tile = 0; tile < TILES; tile++) {
		const [x, y] = [(tile % 2) * TILE, Math.floor(tile / 2) * TILE]
		c.save()
		c.beginPath()
		c.rect(x, y, TILE, TILE)
		c.clip()
		const { look, king } = tileLook(tile)
		// With you as "B", seat B has the you look and seat A the opponent look.
		const seat = look === "you" ? "B" : "A"
		drawStone(c, l, { seat, king }, { x: x + TILE / 2, y: y + TILE / 2 }, "B", {}, style)
		c.restore()
	}
	return atlas
}

const compile = (gl: WebGL2RenderingContext, vert: string, frag: string) => {
	const program = gl.createProgram()
	for (const [type, source] of [
		[gl.VERTEX_SHADER, vert],
		[gl.FRAGMENT_SHADER, frag],
	] as const) {
		const shader = gl.createShader(type)
		if (!shader) {
			throw new Error("The WebGL2 context cannot make a shader")
		}
		gl.shaderSource(shader, source)
		gl.compileShader(shader)
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
			throw new Error(`Shader failed to compile: ${gl.getShaderInfoLog(shader) ?? ""}`)
		}
		gl.attachShader(program, shader)
		gl.deleteShader(shader) // the program keeps it until it is deleted itself
	}
	gl.linkProgram(program)
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		throw new Error(`Program failed to link: ${gl.getProgramInfoLog(program) ?? ""}`)
	}
	return program
}

export type DrawArgs = {
	viewProj: Mat4
	size: { width: number; height: number }
	/** Draw the overlay texture over the stones. */
	overlay: boolean
	/** The stone radius at scale 1, in CSS pixels. */
	base: number
	instances: Float32Array
	count: number
}

/** Every GL object the renderer owns. Make a new one after the context is restored. */
export const createGpu = (gl: WebGL2RenderingContext, style: ResolvedStyle) => {
	const undo: Array<() => void> = []
	const buffer = (data: Float32Array, usage: number) => {
		const b = gl.createBuffer()
		gl.bindBuffer(gl.ARRAY_BUFFER, b)
		gl.bufferData(gl.ARRAY_BUFFER, data, usage)
		undo.push(() => gl.deleteBuffer(b))
		return b
	}
	const program = (vert: string, frag: string) => {
		const p = compile(gl, vert, frag)
		undo.push(() => gl.deleteProgram(p))
		return p
	}
	const texture = (minFilter: number) => {
		const t = gl.createTexture()
		gl.bindTexture(gl.TEXTURE_2D, t)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
		undo.push(() => gl.deleteTexture(t))
		return t
	}
	const vao = () => {
		const v = gl.createVertexArray()
		gl.bindVertexArray(v)
		undo.push(() => gl.deleteVertexArray(v))
		return v
	}
	const attribute = (
		b: WebGLBuffer,
		location: number,
		size: number,
		stride = 0,
		offset = 0,
		divisor = 0,
	) => {
		gl.bindBuffer(gl.ARRAY_BUFFER, b)
		gl.enableVertexAttribArray(location)
		gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset)
		gl.vertexAttribDivisor(location, divisor)
	}
	const upload = (t: WebGLTexture, source: TexImageSource) => {
		gl.bindTexture(gl.TEXTURE_2D, t)
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
	}

	const stone = program(STONE_VERT, STONE_FRAG)
	const shadow = program(SHADOW_VERT, SHADOW_FRAG)
	const board = program(BOARD_VERT, BOARD_FRAG)
	const at = (p: WebGLProgram, name: string) => gl.getUniformLocation(p, name)

	const mesh = lathe(STONE_PROFILE, SEGMENTS)
	const meshVertices = mesh.positions.length / 3
	const positions = buffer(mesh.positions, gl.STATIC_DRAW)
	const normals = buffer(mesh.normals, gl.STATIC_DRAW)
	const corners = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
	const instanceBuffer = buffer(new Float32Array(MAX_INSTANCES * STRIDE), gl.DYNAMIC_DRAW)

	const stoneVao = vao()
	attribute(positions, 0, 3)
	attribute(normals, 1, 3)
	attribute(instanceBuffer, 2, 4, STRIDE * 4, 0, 1)
	attribute(instanceBuffer, 3, 4, STRIDE * 4, 16, 1)
	const shadowVao = vao()
	attribute(corners, 0, 2)
	attribute(instanceBuffer, 2, 4, STRIDE * 4, 0, 1)
	attribute(instanceBuffer, 3, 4, STRIDE * 4, 16, 1)
	const boardVao = vao()
	attribute(corners, 0, 2)
	gl.bindVertexArray(null)

	// The atlas shrinks to a stone a few dozen pixels wide, so it gets mipmaps. The board and the overlay draw 1:1.
	const atlasTexture = texture(gl.LINEAR_MIPMAP_LINEAR)
	const paintStyle = (next: ResolvedStyle) => {
		upload(atlasTexture, paintAtlas(next))
		gl.generateMipmap(gl.TEXTURE_2D)
		const paint = STONE_STYLES[next]
		gl.useProgram(shadow)
		gl.uniform3fv(at(shadow, "uShadow"), [...rgb(paint.shadow.you), ...rgb(paint.shadow.opponent)])
		gl.uniform2f(at(shadow, "uOffset"), paint.offset.x, paint.offset.y)
		gl.useProgram(stone)
		gl.uniform1f(at(stone, "uFlat"), next === "paper" ? 1 : 0)
	}
	const boardTexture = texture(gl.LINEAR)
	const overlayTexture = texture(gl.LINEAR)

	gl.useProgram(shadow)
	gl.uniform3fv(at(shadow, "uRing"), rgb(SUN))
	const loc = {
		stone: { viewProj: at(stone, "uViewProj"), base: at(stone, "uBase") },
		shadow: { viewProj: at(shadow, "uViewProj"), base: at(shadow, "uBase") },
		board: { viewProj: at(board, "uViewProj"), size: at(board, "uSize") },
	}
	gl.useProgram(stone)
	gl.uniform1i(at(stone, "uAtlas"), 0)
	paintStyle(style)
	gl.useProgram(board)
	gl.uniform1i(at(board, "uBoard"), 0)

	return {
		/** Paints the stone atlas again in `next`, and sets the shadow and the shading to match. */
		setStyle: paintStyle,
		/** The board canvas becomes the board texture, drawn under the stones. */
		uploadBoard: (source: TexImageSource) => upload(boardTexture, source),
		/** The hints canvas becomes the overlay texture, drawn over the stones. */
		uploadOverlay: (source: TexImageSource) => upload(overlayTexture, source),
		/** One frame: the board quad, the shadow discs and the stones, each stone set in one instanced draw, then the overlay quad. */
		draw: ({ viewProj, size, overlay, base, instances, count }: DrawArgs) => {
			gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
			gl.clearColor(0, 0, 0, 0)
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
			gl.enable(gl.BLEND)
			gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
			gl.activeTexture(gl.TEXTURE0)

			gl.disable(gl.DEPTH_TEST)
			gl.useProgram(board)
			gl.uniformMatrix4fv(loc.board.viewProj, false, viewProj)
			gl.uniform2f(loc.board.size, size.width, size.height)
			gl.bindTexture(gl.TEXTURE_2D, boardTexture)
			gl.bindVertexArray(boardVao)
			gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

			if (count > 0) {
				gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuffer)
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances, 0, count * STRIDE)

				gl.useProgram(shadow)
				gl.uniformMatrix4fv(loc.shadow.viewProj, false, viewProj)
				gl.uniform1f(loc.shadow.base, base)
				gl.bindVertexArray(shadowVao)
				gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)

				gl.enable(gl.DEPTH_TEST)
				gl.depthFunc(gl.LEQUAL)
				gl.useProgram(stone)
				gl.uniformMatrix4fv(loc.stone.viewProj, false, viewProj)
				gl.uniform1f(loc.stone.base, base)
				gl.bindTexture(gl.TEXTURE_2D, atlasTexture)
				gl.bindVertexArray(stoneVao)
				gl.drawArraysInstanced(gl.TRIANGLES, 0, meshVertices, count)
				gl.disable(gl.DEPTH_TEST)
			}

			if (overlay) {
				// The board quad again with the hints texture, over the stones.
				gl.useProgram(board)
				gl.bindTexture(gl.TEXTURE_2D, overlayTexture)
				gl.bindVertexArray(boardVao)
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
			}
		},
		destroy: () => {
			for (const fn of undo.splice(0)) {
				fn()
			}
		},
	}
}
export type Gpu = ReturnType<typeof createGpu>
