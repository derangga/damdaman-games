import { describe, expect, test } from "bun:test"
import { soundFor } from "../src/audio/ui-sounds"
import { SOUNDS } from "../src/audio/sounds"
import { zzfxSamples } from "../src/audio/zzfx"

const hit = (classes: Array<string> = [], checkbox = false, checked = false) => ({
	checkbox,
	checked,
	classes,
})

describe("menu sounds", () => {
	test("a plain button or link taps", () => {
		expect(soundFor(hit())).toBe("tap")
		expect(soundFor(hit(["gb", "gb-slate"]))).toBe("tap")
	})

	test("tabs navigate and back links go back", () => {
		expect(soundFor(hit(["shell-tab"]))).toBe("nav")
		expect(soundFor(hit(["settings-back"]))).toBe("back")
		expect(soundFor(hit(["reading-back"]))).toBe("back")
	})

	test("a switch sounds by the state it moved to", () => {
		expect(soundFor(hit([], true, true))).toBe("on")
		expect(soundFor(hit([], true, false))).toBe("off")
	})

	test("Play and Rematch buttons stay with their own Click", () => {
		expect(soundFor(hit(["gb", "gb-play"]))).toBeNull()
		expect(soundFor(hit(["gb", "gb-sun"]))).toBeNull()
	})

	test("every sound renders to a short, audible, non-clipping buffer", () => {
		for (const name of ["tap", "nav", "back", "on", "off", "found"] as const) {
			const def = SOUNDS[name]
			expect(def.kind).toBe("zzfx")
			if (def.kind === "zzfx") {
				for (const { params } of def.notes) {
					const samples = zzfxSamples(params)
					const peak = samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0)
					expect(samples.length).toBeLessThan(44_100)
					expect(peak).toBeGreaterThan(0.05)
					expect(peak).toBeLessThanOrEqual(1)
				}
			}
		}
	})
})
