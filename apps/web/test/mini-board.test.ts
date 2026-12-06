import { describe, expect, test } from "bun:test"
import { frameRects, miniBoardGeometry } from "../src/ui/mini-board"

describe("miniBoardGeometry", () => {
	test("the 37-point board fills the artboard's 255 by 455 viewBox with 32 stones and two triangles", () => {
		const g = miniBoardGeometry(16)
		expect([g.width, g.height]).toEqual([255, 455])
		expect(g.stones.filter((s) => s.seat === "A")).toHaveLength(16)
		expect(g.stones.filter((s) => s.seat === "B")).toHaveLength(16)
		expect(g.triangles).toEqual(["28,28 228,28 128,128", "28,428 228,428 128,328"])
	})

	test("the 25-point board is square, has no triangles and starts 10 stones a side", () => {
		const g = miniBoardGeometry(10)
		expect([g.width, g.height]).toEqual([255, 255])
		expect(g.triangles).toEqual([])
		expect(g.stones.filter((s) => s.seat === "A")).toHaveLength(10)
		expect(g.stones.filter((s) => s.seat === "B")).toHaveLength(10)
		expect(g.stones.every((s) => s.y !== 128)).toBe(true) // the middle row starts empty
	})

	test("A starts on the top rows and every line stays inside the viewBox", () => {
		for (const mode of [10, 16] as const) {
			const g = miniBoardGeometry(mode)
			expect(g.stones.filter((s) => s.seat === "A").every((s) => s.y < g.height / 2)).toBe(true)
			for (const l of g.lines) {
				expect(Math.min(l.x1, l.x2, l.y1, l.y2)).toBeGreaterThanOrEqual(28)
				expect(Math.max(l.x1, l.x2)).toBeLessThanOrEqual(g.width)
				expect(Math.max(l.y1, l.y2)).toBeLessThanOrEqual(g.height)
			}
		}
	})
})

describe("frameRects", () => {
	const size = { width: 255, height: 455 }

	test("the toy drop edge is a rounded lip 6 below the frame", () => {
		const { frame, shadow } = frameRects(size, { dx: 0, dy: 0.17 })
		expect(frame).toEqual({ x: 2, y: 2, w: 251, h: 447, rx: 20 })
		expect([shadow.x, shadow.y, shadow.rx]).toEqual([2, 8, 22])
	})

	test("the kite drop edge is a small-cornered shadow that ends inside the viewBox", () => {
		const { frame, shadow } = frameRects(size, { dx: 0.1, dy: 0.1 })
		expect(frame.w).toBeGreaterThanOrEqual(248)
		expect([shadow.x, shadow.y, shadow.rx]).toEqual([7, 7, 5])
		expect(shadow.x + shadow.w).toBeLessThanOrEqual(255)
		expect(shadow.y + shadow.h).toBeLessThanOrEqual(455)
	})
})
