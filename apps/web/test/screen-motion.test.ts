import { describe, expect, test } from "bun:test"
import { motionOf } from "../src/app/screen-motion"

describe("how a screen change moves", () => {
	test("tabs beside each other fade", () => {
		expect(motionOf("lobby", "history")).toBe("fade")
		expect(motionOf("settings", "lobby")).toBe("fade")
	})

	test("a deeper screen moves forward, and the way back moves back", () => {
		expect(motionOf("lobby", "setup")).toBe("forward")
		expect(motionOf("landing", "lobby")).toBe("forward")
		expect(motionOf("setup", "lobby")).toBe("back")
		expect(motionOf("match", "lobby")).toBe("back")
	})

	test("the rules and the privacy page open deeper than every screen that links to them", () => {
		for (const from of ["landing", "setup", "settings"] as const) {
			expect(motionOf(from, "rules")).toBe("forward")
			expect(motionOf("privacy", from)).toBe("back")
		}
	})

	test("arriving at the match has its own motion, from anywhere", () => {
		expect(motionOf("lobby", "match")).toBe("match")
		expect(motionOf("setup", "match")).toBe("match")
	})
})
