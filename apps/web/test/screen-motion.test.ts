import { describe, expect, test } from "bun:test"
import { motionOf, staysInShell } from "../src/app/screen-motion"

describe("how a screen change moves", () => {
	test("tabs beside each other fade", () => {
		expect(motionOf("lobby", "history")).toBe("fade")
		expect(motionOf("settings", "lobby")).toBe("fade")
	})

	test("only a change between two shell screens keeps the tab bar out of a view transition", () => {
		expect(staysInShell("lobby", "history")).toBe(true)
		expect(staysInShell("settings", "settingsAccount")).toBe(true)
		expect(staysInShell("landing", "lobby")).toBe(false)
		expect(staysInShell("settings", "rules")).toBe(false)
	})

	test("the tutorial comes in like the match: a board must not mount inside a view transition", () => {
		expect(motionOf("lobby", "tutorial")).toBe("match")
		expect(motionOf("tutorial", "lobby")).toBe("back")
	})

	test("a deeper screen moves forward, and the way back moves back", () => {
		expect(motionOf("lobby", "setup")).toBe("forward")
		expect(motionOf("landing", "lobby")).toBe("forward")
		expect(motionOf("setup", "lobby")).toBe("back")
		expect(motionOf("match", "lobby")).toBe("back")
	})

	test("a screen under Settings opens deeper, and the way back moves back", () => {
		for (const to of ["settingsAccount", "settingsBoard", "settingsSound"] as const) {
			expect(motionOf("settings", to)).toBe("forward")
			expect(motionOf(to, "settings")).toBe("back")
		}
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
