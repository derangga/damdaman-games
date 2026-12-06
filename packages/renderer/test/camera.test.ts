import { describe, expect, test } from "bun:test"
import { camera } from "../src/shared/camera"
import { layout, pick, toScreen } from "../src/shared/layout"
import { transformPoint } from "../src/shared/mat4"
import { rayPick } from "../src/shared/ray"
import { board10, board16 } from "./boards"

const sizes = [
	{ width: 390, height: 700 },
	{ width: 1280, height: 720 },
	{ width: 320, height: 480 },
]
const boards = [board16, board10]
const seats = ["A", "B"] as const

/** The CSS pixel a world point on the board plane lands on. */
const project = (
	viewProj: Float32Array,
	size: { width: number; height: number },
	x: number,
	z: number,
) => {
	const [nx, ny] = transformPoint(viewProj, x, 0, z)
	return { x: ((nx + 1) / 2) * size.width, y: ((1 - ny) / 2) * size.height }
}

describe("camera", () => {
	test("the board plane lands on the canvas pixel for pixel", () => {
		for (const size of sizes) {
			const { viewProj } = camera(size)
			for (const [x, z] of [
				[0, 0],
				[size.width, size.height],
				[37, 211.5],
				[size.width / 2, size.height / 2],
			] as const) {
				const p = project(viewProj, size, x, z)
				expect(p.x).toBeCloseTo(x, 2)
				expect(p.y).toBeCloseTo(z, 2)
			}
		}
	})

	test("a stone above the plane shows perspective: higher is farther from the centre", () => {
		const size = sizes[0]!
		const [nx0] = transformPoint(camera(size).viewProj, 100, 0, 100)
		const [nx1] = transformPoint(camera(size).viewProj, 100, 20, 100)
		expect(Math.abs(nx1)).toBeGreaterThan(Math.abs(nx0))
	})
})

describe("rayPick", () => {
	test("every point's projected position picks that point, as Canvas 2D does", () => {
		for (const board of boards) {
			for (const size of sizes) {
				for (const you of seats) {
					const l = layout(board, size, you)
					const { viewProj, invViewProj } = camera(size)
					for (const [id, p] of l.positions) {
						const at = project(viewProj, size, p.x, p.y)
						expect(rayPick(invViewProj, l, at.x, at.y, size)).toBe(id)
						expect(pick(l, at.x, at.y)).toBe(id)
					}
				}
			}
		}
	})

	test("matches Canvas 2D pick on every pixel of a grid, with misses included", () => {
		let hits = 0
		for (const board of boards) {
			for (const size of sizes) {
				for (const you of seats) {
					const l = layout(board, size, you)
					const { invViewProj } = camera(size)
					for (let x = 0.3; x < size.width; x += 5.1) {
						for (let y = 0.7; y < size.height; y += 5.1) {
							const expected = pick(l, x, y)
							expect(rayPick(invViewProj, l, x, y, size)).toBe(expected)
							hits += expected ? 1 : 0
						}
					}
				}
			}
		}
		expect(hits).toBeGreaterThan(1000)
	})

	test("a tap more than half a step from every point picks nothing", () => {
		const size = sizes[0]!
		const l = layout(board16, size, "B")
		const { invViewProj } = camera(size)
		const p = toScreen(l, "0,4")!
		// Left of the board's edge point nothing is nearer than it.
		expect(rayPick(invViewProj, l, p.x - l.scale * 0.51, p.y, size)).toBeNull()
		expect(rayPick(invViewProj, l, p.x - l.scale * 0.49, p.y, size)).toBe("0,4")
		expect(rayPick(invViewProj, l, 0, 0, size)).toBeNull()
	})
})
