import { describe, expect, test } from "bun:test"
import { layout, pick, toScreen } from "../src/shared/layout"
import { stoneLook } from "../src/shared/look"
import { board10, board16 } from "./boards"

const sizes = [
	{ width: 390, height: 700 },
	{ width: 1280, height: 720 },
]

describe("layout", () => {
	test("the boards have 37 and 25 points", () => {
		expect([board16.points.length, board10.points.length]).toEqual([37, 25])
	})

	test("every point sits inside the canvas, in both orientations", () => {
		for (const board of [board16, board10]) {
			for (const size of sizes) {
				for (const you of ["A", "B"] as const) {
					const l = layout(board, size, you)
					for (const p of l.positions.values()) {
						expect(p.x).toBeGreaterThan(0)
						expect(p.x).toBeLessThan(size.width)
						expect(p.y).toBeGreaterThan(0)
						expect(p.y).toBeLessThan(size.height)
					}
				}
			}
		}
	})

	test("the board turns half way for seat A, so A's home row is at the bottom", () => {
		const size = sizes[0]!
		const a = layout(board16, size, "A")
		const b = layout(board16, size, "B")
		expect(toScreen(a, "2,0")!.y).toBeGreaterThan(toScreen(a, "2,8")!.y)
		expect(toScreen(b, "2,0")!.y).toBeLessThan(toScreen(b, "2,8")!.y)
	})

	test("the 25-point board has no triangles and the 37-point board has two", () => {
		expect(layout(board10, sizes[0]!, "B").triangles).toHaveLength(0)
		expect(layout(board16, sizes[0]!, "B").triangles).toHaveLength(2)
	})
})

describe("pick", () => {
	test("returns the point for a tap on it, a few px off it, and across orientations", () => {
		for (const board of [board16, board10]) {
			for (const size of sizes) {
				for (const you of ["A", "B"] as const) {
					const l = layout(board, size, you)
					for (const [id, p] of l.positions) {
						expect(pick(l, p.x, p.y)).toBe(id)
						expect(pick(l, p.x + 4, p.y - 3)).toBe(id)
						expect(pick(l, p.x - 5, p.y + 5)).toBe(id)
					}
				}
			}
		}
	})

	test("returns null far from every point", () => {
		const l = layout(board16, sizes[0]!, "B")
		expect(pick(l, 0, 0)).toBeNull()
		const p = toScreen(l, "2,4")!
		// Midway between two neighbours is half a step from both.
		expect(pick(l, p.x + l.scale * 0.5, p.y)).toBeNull()
		expect(pick(l, p.x + l.scale * 0.45, p.y)).toBe("2,4")
	})

	test("returns null on an empty or zero-sized canvas", () => {
		expect(pick(layout(board16, { width: 0, height: 0 }, "B"), 0, 0)).toBeNull()
		expect(pick(layout({ points: [], lines: [] }, sizes[0]!, "B"), 10, 10)).toBeNull()
	})
})

describe("stoneLook", () => {
	test("you are white and the opponent red, whichever seat you hold", () => {
		expect([stoneLook("A", "A"), stoneLook("B", "A")]).toEqual(["you", "opponent"])
		expect([stoneLook("A", "B"), stoneLook("B", "B")]).toEqual(["opponent", "you"])
	})
})
