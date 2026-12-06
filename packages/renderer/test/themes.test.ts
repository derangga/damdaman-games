import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { BoardTheme } from "../src/renderer"
import { FADE_MS, createLookState } from "../src/shared/look-state"
import { chips, grainPixels, pebbles, rng, seedOf, waves, wobble } from "../src/shared/noise"
import { createPlayback } from "../src/shared/playback"
import { STONE_STYLES, resolveStyle } from "../src/shared/style"
import { THEMES, THEME_IDS } from "../src/shared/themes"
import { TILES, tileLook, tileOf } from "../src/shared/look"

const ALL: ReadonlyArray<BoardTheme> = ["toy", "kite", "cement", "teak", "sand", "terrazzo"]
const HEX = /^#[0-9A-Fa-f]{6}$/

describe("THEMES", () => {
	test("has the six themes, each with a label, colours and sizes", () => {
		expect([...THEME_IDS].sort()).toEqual([...ALL].sort())
		for (const id of ALL) {
			const t = THEMES[id]
			expect(t.label.length).toBeGreaterThan(0)
			for (const colour of [t.frame, t.edge.color, t.line.color, t.dot.color]) {
				expect(colour).toMatch(HEX)
			}
			expect(t.line.width).toBeGreaterThan(0)
			expect(t.dot.r).toBeGreaterThan(0)
			expect(t.grain).toBeGreaterThanOrEqual(0)
			expect(t.grain).toBeLessThanOrEqual(1)
			if (t.texture.kind === "chips") {
				expect(t.texture.colors.length).toBeGreaterThan(0)
			}
		}
	})

	test("the themes look different: no two share a frame colour", () => {
		expect(new Set(ALL.map((id) => THEMES[id].frame)).size).toBe(ALL.length)
	})
})

describe("seeded noise", () => {
	test("the same seed gives the same numbers and another seed does not", () => {
		const take = (seed: number) => Array.from({ length: 5 }, rng(seed))
		expect(take(7)).toEqual(take(7))
		expect(take(7)).not.toEqual(take(8))
		expect(take(1).every((v) => v >= 0 && v < 1)).toBe(true)
	})

	test("every texture is repeatable, and a name always gives the same seed", () => {
		const seed = seedOf("terrazzo")
		expect(seedOf("terrazzo")).toBe(seed)
		expect(chips(seed, 5, 9, 5)).toEqual(chips(seed, 5, 9, 5))
		expect(waves(seed, 9)).toEqual(waves(seed, 9))
		expect(pebbles(seed, 5, 9)).toEqual(pebbles(seed, 5, 9))
		expect(wobble(seed, 8, 0.02)).toEqual(wobble(seed, 8, 0.02))
		expect(grainPixels(16, seed)).toEqual(grainPixels(16, seed))
	})

	test("the textures fill the board: chips cover more of a big board and stay inside the frame", () => {
		const big = chips(1, 5, 9, 5)
		expect(big.length).toBeGreaterThan(chips(1, 5, 5, 5).length)
		expect(big.every((c) => c.color >= 0 && c.color < 5 && c.points.length === 5)).toBe(true)
		expect(waves(1, 9).every((w) => w.y >= 0 && w.y < 9)).toBe(true)
		expect(wobble(1, 20, 0.02).every((v) => Math.abs(v) <= 0.02)).toBe(true)
	})

	test("grain is black at no more than 40 percent", () => {
		const px = grainPixels(8, 3)
		for (let i = 0; i < px.length; i += 4) {
			expect([px[i], px[i + 1], px[i + 2]]).toEqual([0, 0, 0])
			expect(px[i + 3] ?? 0).toBeLessThanOrEqual(102)
		}
	})
})

describe("stone styles", () => {
	test("Glossy and Paper stay as they are, and Random picks one of them", () => {
		expect(resolveStyle("glossy", () => 0.9)).toBe("glossy")
		expect(resolveStyle("paper", () => 0.1)).toBe("paper")
		expect(resolveStyle("random", () => 0.1)).toBe("glossy")
		expect(resolveStyle("random", () => 0.9)).toBe("paper")
	})

	test("Random is fixed for a match and picked again for the next", () => {
		const draws = [0.1, 0.9, 0.9]
		const look = createLookState(() => draws.shift() ?? 0)
		look.setStyle("random") // 0.1: Glossy
		for (let i = 0; i < 20; i++) {
			expect(look.style()).toBe("glossy")
		}
		expect(look.newMatch()).toBe(true) // 0.9: Paper
		expect(look.style()).toBe("paper")
		expect(look.newMatch()).toBe(false) // 0.9 again: no change
		expect(look.style()).toBe("paper")
	})

	test("choosing Random again mid-match keeps the draw", () => {
		const draws = [0.1, 0.9]
		const look = createLookState(() => draws.shift() ?? 0)
		look.setStyle("random") // 0.1: Glossy
		expect(look.setStyle("random")).toBe(false)
		expect(look.style()).toBe("glossy")
		expect(draws).toEqual([0.9]) // not drawn again
		expect(look.newMatch()).toBe(true)
		expect(look.style()).toBe("paper")
	})

	test("a fixed style never changes with a new match", () => {
		const look = createLookState(() => 0.9)
		look.setStyle("glossy")
		expect(look.newMatch()).toBe(false)
		expect(look.style()).toBe("glossy")
	})

	test("both styles have a shadow for each side, and the atlas still has a king tile for each", () => {
		for (const style of ["glossy", "paper"] as const) {
			expect(STONE_STYLES[style].shadow.you).toMatch(HEX)
			expect(STONE_STYLES[style].shadow.opponent).toMatch(HEX)
		}
		const kings = [tileOf("A", "B", true), tileOf("B", "B", true)]
		expect(new Set(kings).size).toBe(2)
		for (const tile of kings) {
			expect(tile).toBeLessThan(TILES)
			expect(tileLook(tile).king).toBe(true)
		}
	})
})

describe("createLookState", () => {
	test("a theme change fades from the old board to the new over 200 ms, and ends on the new one", () => {
		const look = createLookState()
		expect(look.board(0)).toEqual({ from: null, to: "toy", t: 1 })
		expect(look.setTheme("teak", 1000, false)).toBe(true)
		expect(look.board(1000)).toEqual({ from: "toy", to: "teak", t: 0 })
		const mid = look.board(1000 + FADE_MS / 2)
		expect(mid.from).toBe("toy")
		expect(mid.t).toBeGreaterThan(0.5) // ease-out is ahead of linear
		expect(mid.t).toBeLessThan(1)
		expect(look.fading(1000 + FADE_MS - 1)).toBe(true)
		expect(look.fading(1000 + FADE_MS)).toBe(false)
		expect(look.board(1000 + FADE_MS)).toEqual({ from: null, to: "teak", t: 1 })
		expect(look.setTheme("teak", 3000, false)).toBe(false)
	})

	test("an instant change, as with reduced motion, shows the new board at once", () => {
		const look = createLookState()
		look.setTheme("sand", 500, true)
		expect(look.board(500)).toEqual({ from: null, to: "sand", t: 1 })
		expect(look.fading(500)).toBe(false)
	})

	test("one renderer's choice never reaches another's", () => {
		const mine = createLookState(() => 0.1)
		const theirs = createLookState(() => 0.9)
		mine.setTheme("kite", 0, true)
		mine.setStyle("paper")
		expect(theirs.board(0).to).toBe("toy")
		expect(theirs.style()).toBe("glossy")
		theirs.setTheme("terrazzo", 0, true)
		theirs.setStyle("random")
		expect(mine.board(0).to).toBe("kite")
		expect(mine.style()).toBe("paper")
		expect(theirs.board(0).to).toBe("terrazzo")
		expect(theirs.style()).toBe("paper") // its own Random draw, 0.9
	})
})

describe("the frame loop during a fade", () => {
	let frames: Array<(now: number) => void> = []
	type Clock = {
		requestAnimationFrame: (cb: (now: number) => void) => number
		cancelAnimationFrame: (id: number) => void
	}
	const clock = globalThis as unknown as Clock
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

	test("draws every frame while the board fades and sleeps after", () => {
		const look = createLookState()
		let drawn = 0
		const p = createPlayback({ draw: () => drawn++, animating: look.fading })
		const start = performance.now()
		look.setTheme("cement", start, false)
		p.wake()
		const tick = (now: number) => {
			const due = frames
			frames = []
			for (const cb of due) {
				cb(now)
			}
		}
		tick(start + 50)
		expect(frames).toHaveLength(1)
		tick(start + 150)
		expect(frames).toHaveLength(1)
		tick(start + FADE_MS + 10)
		expect(frames).toHaveLength(0)
		expect(drawn).toBe(3)
	})

	test("a step that ends mid-fade leaves the loop running until the fade ends", async () => {
		const fadeEnd = 1600
		clock.cancelAnimationFrame = (id) => {
			frames[id - 1] = () => {} // a cancelled frame does not run
		}
		const p = createPlayback({ draw: () => {}, animating: (now) => now > 500 && now < fadeEnd })
		p.updateStones([{ point: "2,3", seat: "A", king: false }])
		const run = p.animate([{ path: ["2,3", "2,4"], captured: [] }])
		const tick = (now: number) => {
			const due = frames
			frames = []
			for (const cb of due) {
				cb(now)
			}
		}
		tick(1000) // the step starts
		tick(1500) // the step is over, the fade is not
		await run
		expect(frames).toHaveLength(1)
		tick(1700)
		expect(frames).toHaveLength(0)
	})
})
