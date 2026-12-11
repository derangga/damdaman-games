import { invert, lookAt, multiply, perspective } from "./mat4"
import type { Mat4 } from "./mat4"

export type Camera = { viewProj: Mat4; invViewProj: Mat4 }

const FOVY = Math.PI / 4

// World units are CSS pixels: x right, z down the screen, y up. The camera looks straight down from the height where
// y = 0 exactly fills the canvas, so every board point lands on the pixel `layout` gives it.
export const camera = (size: { width: number; height: number }): Camera => {
	const { width, height } = size
	const distance = height / 2 / Math.tan(FOVY / 2)
	const proj = perspective(FOVY, width / height, distance * 0.1, distance * 2)
	const view = lookAt([width / 2, distance, height / 2], [width / 2, 0, height / 2], [0, 0, -1])
	const viewProj = multiply(proj, view)
	return { viewProj, invViewProj: invert(viewProj) }
}
