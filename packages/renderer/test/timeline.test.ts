import { describe, expect, test } from "bun:test"
import type { AnimStep } from "../src/renderer"
import { MS, plan, sample } from "../src/shared/timeline"

const step = (path: Array<string>, captured: Array<string> = []): AnimStep => ({ path, captured })
const twoJumps = step(["2,6", "2,4", "0,2"], ["2,5", "1,3"])

describe("motion timings", () => {
	test("a step slides 200 ms, then lands 100 ms", () => {
		const p = plan(step(["2,5", "2,4"]), false)
		expect(p.segments).toEqual([{ kind: "slide", from: "2,5", to: "2,4", start: 0, duration: 200 }])
		expect(p.landAt).toBe(200)
		expect(p.total).toBe(200 + MS.land)
	})

	test("a king slide adds 60 ms per extra point, at most 400 ms", () => {
		expect(plan(step(["2,0", "2,3"]), false).segments[0]?.duration).toBe(320)
		expect(plan(step(["2,0", "2,7"]), false).segments[0]?.duration).toBe(400)
	})

	test("a two-jump turn plays in about 700 ms", () => {
		const p = plan(twoJumps, false)
		expect(p.segments.map((s) => [s.kind, s.start, s.duration])).toEqual([
			["hop", 0, 260],
			["hop", 320, 260],
		])
		expect(p.total).toBe(260 + 60 + 260 + 100)
	})

	test("each captured stone leaves from the halfway point of its own hop", () => {
		const { leaves } = plan(twoJumps, false)
		expect(leaves).toEqual([
			{ point: "2,5", start: 130, duration: 180, scaleTo: 0.85 },
			{ point: "1,3", start: 450, duration: 180, scaleTo: 0.85 },
		])
	})

	test("the hop peaks at the halfway point, and the stone settles at 104% then 100%", () => {
		const p = plan(twoJumps, false)
		expect(sample(p, 130).mover[0]?.arc).toBeCloseTo(1)
		expect(sample(p, 0).mover[0]?.arc).toBeCloseTo(0)
		expect(sample(p, 590).mover[0]?.scale).toBeGreaterThan(1)
		expect(sample(p, p.total).mover[0]).toMatchObject({ point: "0,2", scale: 1 })
	})

	test("a DAM claim pops each stone in 220 ms", () => {
		const p = plan(step([], ["1,1", "3,1"]), false)
		expect(p.mover).toBeNull()
		expect(p.total).toBe(220)
		expect(sample(p, 220).leaves.get("1,1")).toEqual({ alpha: 0, scale: 1.15 })
	})
})

describe("reduced motion", () => {
	test("every slide and hop is a 120 ms crossfade, with no pause and no land", () => {
		for (const s of [step(["2,5", "2,4"]), step(["2,0", "2,7"]), twoJumps]) {
			const p = plan(s, true)
			expect(p.segments.every((seg) => seg.kind === "fade" && seg.duration === 120)).toBe(true)
			expect(p.landAt).toBeNull()
			expect(p.total).toBe(120 * p.segments.length)
		}
	})

	test("the stone fades out at its start and in at its end while the captured stone fades", () => {
		const p = plan(step(["2,6", "2,4"], ["2,5"]), true)
		expect(p.leaves).toEqual([{ point: "2,5", start: 0, duration: 120, scaleTo: 1 }])
		const mid = sample(p, 60)
		expect(mid.mover.map((m) => m.point)).toEqual(["2,6", "2,4"])
		expect(mid.mover[0]!.alpha + mid.mover[1]!.alpha).toBeCloseTo(1)
		expect(mid.mover.every((m) => m.u === 0 && m.arc === 0)).toBe(true)
		expect(sample(p, 120).leaves.get("2,5")?.alpha).toBe(0)
		expect(sample(p, 120).mover).toEqual([expect.objectContaining({ point: "2,4", alpha: 1 })])
	})

	test("a DAM claim fades its stones in 120 ms", () => {
		const p = plan(step([], ["1,1"]), true)
		expect(p.total).toBe(120)
		expect(sample(p, 120).leaves.get("1,1")).toEqual({ alpha: 0, scale: 1 })
	})
})
