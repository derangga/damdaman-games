import { describe, expect, test } from "bun:test"
import { currentTab, tabs } from "../src/app/shell-tabs"

describe("the app shell", () => {
	test("each shell screen marks its own tab as current", () => {
		expect(currentTab("lobby")).toBe("play")
		expect(currentTab("history")).toBe("history")
		expect(currentTab("settings")).toBe("settings")
	})

	test("match setup counts as Play", () => {
		expect(currentTab("setup")).toBe("play")
	})

	test("landing, the match and the tutorial have no current tab", () => {
		expect(currentTab("landing")).toBeNull()
		expect(currentTab("match")).toBeNull()
		expect(currentTab("tutorial")).toBeNull()
	})

	test("the shell links only to the lobby, history and settings", () => {
		expect(tabs.map((tab) => tab.to)).toEqual(["lobby", "history", "settings"])
	})
})
