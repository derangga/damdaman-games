import { describe, expect, test } from "bun:test"
import { pointId } from "@damdaman/engine"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MiniBoard } from "../src/ui/MiniBoard"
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

describe("miniBoardGeometry with a given position", () => {
	const stones = [
		{ point: pointId(2, 5), seat: "B" as const },
		{ point: pointId(2, 0), seat: "B" as const, king: true },
		{ point: pointId(0, 3), seat: "A" as const },
	]

	test("draws only the stones it is given, at their points, with the king flag", () => {
		const g = miniBoardGeometry(16, { stones })
		// x = 28 + 50 * column, y = 28 + 50 * row, as the 255 by 455 artboard places them.
		expect(g.stones).toEqual([
			{ x: 128, y: 278, seat: "B", king: false },
			{ x: 128, y: 28, seat: "B", king: true },
			{ x: 28, y: 178, seat: "A", king: false },
		])
	})

	test("an empty list draws no stones, and no list is the start position", () => {
		expect(miniBoardGeometry(10, { stones: [] }).stones).toEqual([])
		expect(miniBoardGeometry(10).stones).toHaveLength(20)
		expect(miniBoardGeometry(10).stones.some((s) => s.king)).toBe(false)
	})

	test("a move path becomes a line through its points that stops where the arrow head starts", () => {
		const jump = [pointId(2, 5), pointId(2, 3)]
		const { path } = miniBoardGeometry(10, { path: jump })
		// The 25-point board starts at row 2, so row 5 is y 178 and row 3 is y 78. The head is 15 long, its tip on the last point.
		expect(path).toEqual({ line: "128,178 128,93", head: "128,78 137,93 119,93" })
	})

	test("a chain keeps every point it passes", () => {
		const chain = [pointId(2, 6), pointId(2, 4), pointId(4, 2)]
		const line = miniBoardGeometry(10, { path: chain }).path?.line.split(" ") ?? []
		expect(line).toHaveLength(3)
		expect(line.slice(0, 2)).toEqual(["128,228", "128,128"])
	})

	test("there is no path without two points", () => {
		expect(miniBoardGeometry(10).path).toBeNull()
		expect(miniBoardGeometry(10, { path: [pointId(2, 5)] }).path).toBeNull()
	})
})

describe("MiniBoard", () => {
	const draw = (props: Partial<Parameters<typeof MiniBoard>[0]>) =>
		renderToStaticMarkup(createElement(MiniBoard, { mode: 16, theme: "toy", ...props }))
	const count = (markup: string, text: string) => markup.split(text).length - 1
	/** One drop shadow sits under each stone: the red's `#9E2414` and the white's `#B9C6DC`. */
	const stonesIn = (markup: string) => count(markup, "#9E2414") + count(markup, "#B9C6DC")

	test("is bare without stones, starts full with `true` and draws a given position", () => {
		expect(stonesIn(draw({}))).toBe(0)
		expect(stonesIn(draw({ stones: true }))).toBe(32)
		const given = draw({
			stones: [
				{ point: pointId(2, 0), seat: "B", king: true },
				{ point: pointId(1, 3), seat: "A" },
			],
		})
		expect(stonesIn(given)).toBe(2)
		expect(count(given, "<polygon")).toBe(3) // the two triangles of the board, and one crown
	})

	test("draws the move as an arrow and stays hidden from screen readers", () => {
		const moved = draw({ stones: [], path: [pointId(2, 0), pointId(2, 3)] })
		expect(count(moved, "<polyline")).toBe(2)
		expect(moved).toContain("128,28 128,163")
		expect(moved).toContain('aria-hidden="true"')
		expect(count(draw({ stones: [] }), "<polyline")).toBe(0)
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
