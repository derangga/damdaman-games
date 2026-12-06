import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { StoneInstance } from "../src/renderer"
import { tileLook, tileOf, TILES } from "../src/shared/look"
import { createPlayback } from "../src/shared/playback"

const stones: Array<StoneInstance> = [
	{ point: "2,3", seat: "A", king: false },
	{ point: "2,5", seat: "B", king: false },
]
const step = { path: ["2,3", "2,4"], captured: [] }

// A frame clock the test turns by hand.
let frames: Array<(now: number) => void> = []
type Clock = {
	requestAnimationFrame: (cb: (now: number) => void) => number
	cancelAnimationFrame: (id: number) => void
}
const clock = globalThis as unknown as Clock // the test tsconfig has no DOM types
const { requestAnimationFrame: realRaf, cancelAnimationFrame: realCancel } = clock
beforeEach(() => {
	frames = []
	clock.requestAnimationFrame = (cb) => frames.push(cb)
	clock.cancelAnimationFrame = () => {}
})
afterEach(() => {
	clock.requestAnimationFrame = realRaf
	clock.cancelAnimationFrame = realCancel
})
const tick = (now: number) => {
	const due = frames
	frames = []
	for (const cb of due) {
		cb(now)
	}
}

describe("createPlayback", () => {
	test("a step runs on the frame loop, shows the mover while it runs, then ends on the new position", async () => {
		const seen: Array<boolean> = []
		const p = createPlayback({ draw: (now) => seen.push(p.scene(now, 20).mover !== null) })
		p.updateStones(stones)
		p.showPath([], ["2,4"])
		let done = false
		const run = p.animate([step]).then(() => (done = true))
		tick(1000)
		expect(p.scene(1000, 20).mover?.point).toBe("2,3")
		tick(1100)
		expect(done).toBe(false)
		tick(1000 + 400)
		await run
		const end = p.scene(2000, 20)
		expect(end.mover).toBeNull()
		expect(end.stones.map((st) => st.point)).toEqual(["2,4", "2,5"])
		expect(seen).toContain(true)
		expect(frames).toHaveLength(0) // the loop sleeps when nothing moves
	})

	test("stop(true) resolves a pending animate and applies the step, and updateStones drops it", async () => {
		const p = createPlayback({ draw: () => {} })
		p.updateStones(stones)
		const run = p.animate([step, { path: ["2,4", "2,3"], captured: [] }])
		p.stop(true)
		await run
		expect(p.scene(0, 20).stones.map((st) => st.point)).toEqual(["2,4", "2,5"])
		const again = p.animate([step])
		p.updateStones(stones)
		await again
		expect(p.scene(0, 20).stones.map((st) => st.point)).toEqual(["2,3", "2,5"])
	})

	test("a backend that cannot draw ends each step where it would have, without waiting for frames", async () => {
		const p = createPlayback({ draw: () => {}, playable: () => false })
		p.updateStones(stones)
		await p.animate([step])
		expect(p.scene(0, 20).stones.map((st) => st.point)).toEqual(["2,4", "2,5"])
		expect(frames).toHaveLength(0)
	})

	test("a selected stone rises and shows its ring, and reduced motion keeps only the ring", () => {
		const p = createPlayback({ draw: () => {} })
		p.updateStones(stones)
		p.showPath(["2,3", "2,4"], [])
		const lifted = p.scene(performance.now() + 500, 20).fx.get("2,3")
		expect(lifted?.ring).toBeCloseTo(1, 3)
		expect(lifted?.rise).toBeGreaterThan(0)
		p.setReducedMotion(true)
		expect(p.scene(performance.now() + 500, 20).fx.get("2,3")).toEqual({ ring: 1 })
	})
})

describe("tiles", () => {
	test("tileOf and tileLook are inverses, and every tile is used once", () => {
		const seen = new Set<number>()
		for (const seat of ["A", "B"] as const) {
			for (const king of [false, true]) {
				const tile = tileOf(seat, "B", king)
				seen.add(tile)
				expect(tile).toBeLessThan(TILES)
				expect(tileLook(tile)).toEqual({ look: seat === "B" ? "you" : "opponent", king })
			}
		}
		expect(seen.size).toBe(TILES)
	})
})
