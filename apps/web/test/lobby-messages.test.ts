import { describe, expect, test } from "bun:test"
import { presetRules } from "@damdaman/engine"
import { InviteClosedReason } from "@damdaman/protocol"
import {
	can,
	closedMessage,
	errorMessage,
	formatLeft,
	initials,
	noticeMessage,
	openMessage,
	secondsLeft,
	setupLabel,
} from "../src/app/lobby-messages"

const reasons = InviteClosedReason.literals

describe("closedMessage", () => {
	test("every reason has its own message for both sides", () => {
		for (const mine of [true, false]) {
			const texts = reasons.map((reason) => closedMessage(reason, mine))
			expect(new Set(texts).size).toBe(reasons.length)
			for (const text of texts) {
				expect(text.length).toBeGreaterThan(0)
			}
		}
	})

	test("the sender and the receiver read different words", () => {
		expect(closedMessage("busy", true)).toBe(
			"Your friend is in a match or the queue. Try again later.",
		)
		expect(closedMessage("accepted_elsewhere", true)).toContain(
			"Your friend accepted another invite",
		)
		expect(closedMessage("cancelled", false)).toBe("Your friend cancelled the invite.")
		for (const reason of reasons) {
			expect(closedMessage(reason, true)).not.toBe(closedMessage(reason, false))
		}
	})
})

describe("openMessage", () => {
	test("delivered says nothing", () => {
		expect(openMessage({ kind: "delivered" })).toBeNull()
	})

	test("every other result says something", () => {
		expect(openMessage({ kind: "taken" })).toContain("opened by someone else")
		expect(openMessage({ kind: "self" })).toContain("your own")
		expect(openMessage({ kind: "unavailable" })).toContain("try the link again")
		expect(openMessage({ kind: "signedOut" })).toContain("Sign in")
		const closed = reasons.map((reason) => openMessage({ kind: "closed", reason }))
		expect(new Set(closed).size).toBe(reasons.length)
		for (const text of closed.filter((_, index) => reasons[index] !== "busy")) {
			expect(text).toContain("no longer open")
		}
	})

	test("busy on the open path is about the opener", () => {
		expect(openMessage({ kind: "closed", reason: "busy" })).toBe(
			"This invite closed because you were in a match or the queue when you opened it. Ask your friend for a new link.",
		)
	})
})

describe("errorMessage and noticeMessage", () => {
	test("known tags, and a fallback for the rest", () => {
		const texts = ["StatusConflict", "RpcFailed", "RateLimited", "ParseError", "Whatever"].map(
			errorMessage,
		)
		expect(new Set(texts).size).toBe(5)
		expect(errorMessage("Other")).toBe(errorMessage("Whatever"))
	})

	test("a notice picks the matching message", () => {
		const reason = InviteClosedReason.literals[0]
		expect(noticeMessage({ kind: "closed", inviteId: "iv_x" as never, reason, mine: true })).toBe(
			closedMessage(reason, true),
		)
		expect(noticeMessage({ kind: "error", tag: "RpcFailed", message: "raw" })).toBe(
			errorMessage("RpcFailed"),
		)
	})
})

describe("setupLabel", () => {
	test("names the preset and the stones", () => {
		expect(setupLabel({ preset: "klasik", rules: presetRules("klasik", 16) })).toBe(
			"Klasik · 16 stones",
		)
		expect(setupLabel({ preset: "raja-terbang", rules: presetRules("raja-terbang", 10) })).toBe(
			"Raja terbang · 10 stones",
		)
		expect(setupLabel({ preset: "custom", rules: presetRules("klasik", 10) })).toBe(
			"Custom · 10 stones",
		)
	})
})

describe("can", () => {
	test("the queue and invites follow the status table", () => {
		expect(can("idle", "live")).toEqual({ queue: true, invite: true, answer: false, live: true })
		expect(can("invited", "live")).toEqual({
			queue: true,
			invite: false,
			answer: true,
			live: true,
		})
		expect(can("queued", "live")).toEqual({
			queue: false,
			invite: false,
			answer: false,
			live: true,
		})
		expect(can("inviting", "live")).toEqual({
			queue: false,
			invite: false,
			answer: false,
			live: true,
		})
		expect(can("in_match", "live")).toEqual({
			queue: false,
			invite: false,
			answer: false,
			live: true,
		})
	})

	test("nothing works while the socket is not live", () => {
		expect(can("idle", "connecting")).toEqual({
			queue: false,
			invite: false,
			answer: false,
			live: false,
		})
		expect(can("invited", "closed")).toEqual({
			queue: false,
			invite: false,
			answer: false,
			live: false,
		})
		expect(can("queued", "closed").live).toBe(false)
	})

	test("after Accept the buttons wait for the server", () => {
		expect(can("invited", "live", true)).toEqual({
			queue: false,
			invite: false,
			answer: false,
			live: true,
		})
	})
})

describe("countdown", () => {
	test("rounds up and stops at 0", () => {
		expect(secondsLeft(10_000, 0)).toBe(10)
		expect(secondsLeft(10_000, 500)).toBe(10)
		expect(secondsLeft(10_000, 9001)).toBe(1)
		expect(secondsLeft(10_000, 20_000)).toBe(0)
	})

	test("formats seconds and minutes", () => {
		expect(formatLeft(42)).toBe("42s")
		expect(formatLeft(0)).toBe("0s")
		expect(formatLeft(60)).toBe("1:00")
		expect(formatLeft(581)).toBe("9:41")
	})
})

describe("initials", () => {
	test("two letters at most", () => {
		expect(initials("Sekar W.")).toBe("SW")
		expect(initials("dimas")).toBe("D")
		expect(initials("a b c")).toBe("AB")
		expect(initials("  ")).toBe("?")
	})
})
