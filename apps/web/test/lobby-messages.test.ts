import { describe, expect, test } from "bun:test"
import { presetRules } from "@damdaman/engine"
import { InviteClosedReason } from "@damdaman/protocol"
import type { InviteIn } from "@damdaman/protocol"
import {
	can,
	closedMessage,
	connectionMessage,
	errorMessage,
	formatLeft,
	initials,
	inviteAnnouncement,
	noticeMessage,
	openMessage,
	secondsLeft,
	setupLabel,
} from "../src/app/lobby-messages"
import { inLocale, LOCALES } from "./locale"

const reasons = InviteClosedReason.literals

/** Each check runs once per language, so a message that is missing, shared or left in English shows up. */
describe.each(LOCALES)("lobby messages in %s", (locale) => {
	const say = <A>(run: () => A): A => inLocale(locale, run)

	describe("closedMessage", () => {
		test("every reason has its own message for both sides", () => {
			for (const mine of [true, false]) {
				const texts = say(() => reasons.map((reason) => closedMessage(reason, mine)))
				expect(new Set(texts).size).toBe(reasons.length)
				for (const text of texts) {
					expect(text.length).toBeGreaterThan(0)
				}
			}
		})

		test("the sender and the receiver read different words", () => {
			for (const reason of reasons) {
				expect(say(() => closedMessage(reason, true))).not.toBe(
					say(() => closedMessage(reason, false)),
				)
			}
		})
	})

	describe("openMessage", () => {
		test("delivered says nothing", () => {
			expect(say(() => openMessage({ kind: "delivered" }))).toBeNull()
		})

		test("every other result says something of its own", () => {
			const results = [
				{ kind: "taken" },
				{ kind: "self" },
				{ kind: "unavailable" },
				{ kind: "signedOut" },
				...reasons.map((reason) => ({ kind: "closed", reason }) as const),
			] as const
			const texts = say(() => results.map(openMessage))
			expect(texts.every((text) => text !== null && text.length > 0)).toBe(true)
			expect(new Set(texts).size).toBe(results.length)
		})
	})

	describe("errorMessage, noticeMessage and connectionMessage", () => {
		test("known tags, and a fallback for the rest", () => {
			const texts = say(() =>
				["StatusConflict", "RpcFailed", "RateLimited", "ParseError", "Whatever"].map(errorMessage),
			)
			expect(new Set(texts).size).toBe(5)
			expect(say(() => errorMessage("Other"))).toBe(say(() => errorMessage("Whatever")))
		})

		test("the server's own words are never shown", () => {
			const notice = { kind: "error", tag: "RpcFailed", message: "raw server text" } as const
			expect(say(() => noticeMessage(notice))).not.toContain("raw server text")
		})

		test("a notice picks the matching message", () => {
			const reason = InviteClosedReason.literals[0]
			expect(
				say(() => noticeMessage({ kind: "closed", inviteId: "iv_x" as never, reason, mine: true })),
			).toBe(say(() => closedMessage(reason, true)))
			expect(say(() => noticeMessage({ kind: "error", tag: "RpcFailed", message: "raw" }))).toBe(
				say(() => errorMessage("RpcFailed")),
			)
		})

		test("each connection that is not live has its own message, the rate limit included", () => {
			expect(connectionMessage("live")).toBeNull()
			const texts = say(() => (["connecting", "closed", "limited"] as const).map(connectionMessage))
			expect(new Set(texts).size).toBe(3)
			expect(texts.every((text) => text !== null && text.length > 0)).toBe(true)
		})
	})
})

describe("the words of the lobby", () => {
	const inIndonesian = <A>(run: () => A): A => inLocale("id", run)

	test("English", () => {
		expect(closedMessage("busy", true)).toBe(
			"Your friend is in a match or the queue. Try again later.",
		)
		expect(closedMessage("accepted_elsewhere", true)).toContain(
			"Your friend accepted another invite",
		)
		expect(closedMessage("cancelled", false)).toBe("Your friend cancelled the invite.")
		expect(openMessage({ kind: "taken" })).toContain("opened by someone else")
		expect(openMessage({ kind: "self" })).toContain("your own")
		expect(openMessage({ kind: "unavailable" })).toContain("try the link again")
		expect(openMessage({ kind: "signedOut" })).toContain("Sign in")
		expect(openMessage({ kind: "closed", reason: "busy" })).toBe(
			"This invite closed because you were in a match or the queue when you opened it. Ask your friend for a new link.",
		)
		expect(connectionMessage("limited")).toBe(
			"You opened too many connections. Wait a minute, then reload the page.",
		)
	})

	test("Indonesian", () => {
		expect(inIndonesian(() => closedMessage("cancelled", false))).toBe(
			"Teman kamu membatalkan undangan.",
		)
		expect(inIndonesian(() => openMessage({ kind: "signedOut" }))).toBe(
			"Kamu belum masuk. Masuk dulu, lalu buka tautannya lagi.",
		)
		expect(inIndonesian(() => connectionMessage("limited"))).toBe(
			"Kamu membuka terlalu banyak koneksi. Tunggu satu menit, lalu muat ulang halaman.",
		)
		expect(inIndonesian(() => errorMessage("RateLimited"))).toBe(
			"Kamu mengirim undangan terlalu cepat. Tunggu satu menit, lalu coba lagi.",
		)
	})
})

describe("setupLabel", () => {
	test("names the preset and the stones", () => {
		expect(setupLabel({ preset: "klasik", rules: presetRules("klasik", 16) })).toBe(
			"Klasik, 16 stones",
		)
		expect(setupLabel({ preset: "raja-terbang", rules: presetRules("raja-terbang", 10) })).toBe(
			"Raja terbang, 10 stones",
		)
		expect(setupLabel({ preset: "custom", rules: presetRules("klasik", 10) })).toBe(
			"Custom, 10 stones",
		)
	})

	test("the preset names stay Indonesian and the rest is translated", () => {
		const labels = inLocale("id", () =>
			(["klasik", "wajib-makan", "raja-terbang", "custom"] as const).map((preset) =>
				setupLabel({ preset, rules: presetRules("klasik", 10) }),
			),
		)
		expect(labels).toEqual([
			"Klasik, 10 bidak",
			"Wajib makan, 10 bidak",
			"Raja terbang, 10 bidak",
			"Atur sendiri, 10 bidak",
		])
	})
})

describe("inviteAnnouncement", () => {
	const invite = {
		from: { name: "Sekar" },
		setup: { preset: "klasik", rules: presetRules("klasik", 16) },
	} as InviteIn

	test("is what a screen reader says for a new invite, in each language", () => {
		expect(inviteAnnouncement(invite)).toBe("Sekar invites you, Klasik, 16 stones")
		expect(inLocale("id", () => inviteAnnouncement(invite))).toBe(
			"Sekar mengundang kamu, Klasik, 16 bidak",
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
