import { describe, expect, test } from "bun:test"
import { board, pointId } from "../src/index"

const stats = (mode: 10 | 16) => {
	const b = board(mode)
	const sizes = [...b.neighbours.values()].map((n) => n.size)
	return {
		points: b.points.length,
		lines: b.lines.length,
		pairs: sizes.reduce((a, c) => a + c, 0) / 2,
		eightNeighbours: sizes.filter((s) => s === 8).length,
	}
}

describe("board", () => {
	test("mode 16 has 37 points, 20 lines, 76 neighbour pairs, 7 points with 8 neighbours", () => {
		expect(stats(16)).toEqual({ points: 37, lines: 20, pairs: 76, eightNeighbours: 7 })
	})

	test("mode 10 has 25 points, 16 lines, 56 neighbour pairs", () => {
		expect(stats(10)).toMatchObject({ points: 25, lines: 16, pairs: 56 })
	})

	test("every line is straight and evenly spaced", () => {
		for (const mode of [10, 16] as const) {
			for (const line of board(mode).lines) {
				const xy = line.map((id) => id.split(",").map(Number) as [number, number])
				const [dx, dy] = [xy[1]![0] - xy[0]![0], xy[1]![1] - xy[0]![1]]
				expect([-2, -1, 0, 1, 2]).toContain(dx)
				expect([-2, -1, 0, 1, 2]).toContain(dy)
				expect(dx !== 0 || dy !== 0).toBe(true)
				xy.slice(1).forEach(([x, y], i) => {
					expect([x - xy[i]![0], y - xy[i]![1]]).toEqual([dx, dy])
				})
			}
		}
	})

	test("neighbours are symmetric", () => {
		for (const mode of [10, 16] as const) {
			const b = board(mode)
			for (const [a, ns] of b.neighbours) {
				for (const n of ns.keys()) {
					expect(b.neighbours.get(n)?.has(a)).toBe(true)
				}
			}
		}
	})

	test("beyond gives the next point on the same line, or null at the end", () => {
		const b = board(16)
		expect(b.neighbours.get(pointId(2, 0))?.get(pointId(2, 1))).toBe(pointId(2, 2))
		expect(b.neighbours.get(pointId(2, 1))?.get(pointId(2, 0))).toBeNull()
		expect(b.neighbours.get(pointId(0, 0))?.get(pointId(1, 1))).toBe(pointId(2, 2))
	})

	test("mode 10 keeps only the square", () => {
		const b = board(10)
		expect(b.neighbours.get(pointId(2, 2))?.get(pointId(2, 1))).toBeUndefined()
		expect(b.neighbours.get(pointId(2, 2))?.get(pointId(3, 3))).toBe(pointId(4, 4))
	})

	test("boards are memoised", () => {
		expect(board(16)).toBe(board(16))
	})
})
