import { describe, expect, test } from "bun:test"
import { MAX_INSTANCES, STRIDE, writeInstances } from "../src/shared/instances"
import { layout, toScreen } from "../src/shared/layout"
import type { StoneInstance } from "../src/renderer"
import { HOP_PEAK } from "../src/shared/timeline"
import { board16 } from "./boards"

const size = { width: 390, height: 700 }
const l = layout(board16, size, "B")
const rows = (out: Float32Array, n: number) =>
	Array.from({ length: n }, (_, i) => Array.from(out.subarray(i * STRIDE, (i + 1) * STRIDE)))

describe("writeInstances", () => {
	const stones: Array<StoneInstance> = [
		{ point: "2,6", seat: "B", king: false },
		{ point: "2,2", seat: "A", king: true },
		{ point: "0,4", seat: "B", king: true },
	]

	test("packs position, look tile and defaults, one row per stone", () => {
		const out = new Float32Array(MAX_INSTANCES * STRIDE)
		const n = writeInstances(out, l, "B", stones, new Map())
		expect(n).toBe(3)
		const [you, opponentKing, youKing] = rows(out, n)
		const p = toScreen(l, "2,6")!
		expect(you![0]).toBeCloseTo(p.x, 3)
		expect(you![1]).toBeCloseTo(p.y, 3)
		// rise 0, scale 1, alpha 1, tile 0 (you), ring 0
		expect(you!.slice(2)).toEqual([0, 1, 1, 0, 0, 0])
		expect(opponentKing![5]).toBe(3)
		expect(youKing![5]).toBe(2)
	})

	test("the look follows who you are, not the seat", () => {
		const out = new Float32Array(MAX_INSTANCES * STRIDE)
		writeInstances(out, l, "A", stones, new Map())
		expect([out[5], out[STRIDE + 5]]).toEqual([1, 2])
	})

	test("applies the fx of a point", () => {
		const out = new Float32Array(MAX_INSTANCES * STRIDE)
		writeInstances(
			out,
			l,
			"B",
			stones,
			new Map([["2,6", { alpha: 0.5, scale: 1.12, rise: 7, ring: 1 }]]),
		)
		expect(rows(out, 1)[0]!.slice(2)).toEqual([7, Math.fround(1.12), 0.5, 0, 1, 0])
	})

	test("draws the mover at each of its copies instead of resting, halfway between two points", () => {
		const out = new Float32Array(MAX_INSTANCES * STRIDE)
		const n = writeInstances(out, l, "B", stones, new Map(), {
			point: "2,6",
			draws: [{ point: "2,6", to: "2,4", u: 0.5, arc: 1, alpha: 1, scale: 1 }],
		})
		expect(n).toBe(3)
		const hop = rows(out, n).at(-1)!
		const [a, b] = [toScreen(l, "2,6")!, toScreen(l, "2,4")!]
		expect(hop[0]).toBeCloseTo((a.x + b.x) / 2, 3)
		expect(hop[1]).toBeCloseTo((a.y + b.y) / 2, 3)
		expect(hop[2]).toBeCloseTo(HOP_PEAK * l.scale, 3)
	})

	test("drops stones the buffer has no room for, and stones off the board", () => {
		expect(writeInstances(new Float32Array(STRIDE * 2), l, "B", stones, new Map())).toBe(2)
		const off = [{ point: "9,9", seat: "A", king: false }] satisfies Array<StoneInstance>
		expect(writeInstances(new Float32Array(STRIDE), l, "B", off, new Map())).toBe(0)
	})
})
