import type { InviteId, InviteIn } from "@damdaman/protocol"
import { describe, expect, test } from "bun:test"
import { shouldNotify, takeUnseen } from "../src/pwa/notify"

const id = (letter: string) => `iv_${letter.repeat(26)}` as InviteId
const invite = (letter: string) => ({ inviteId: id(letter) }) as InviteIn

describe("invite notifications", () => {
	test("one invite is announced once, however often the list arrives", () => {
		const seen = new Set<InviteId>()
		expect(takeUnseen(seen, [invite("a")]).map((i) => i.inviteId)).toEqual([id("a")])
		expect(takeUnseen(seen, [invite("a")])).toEqual([])
		expect(takeUnseen(seen, [invite("a"), invite("b")]).map((i) => i.inviteId)).toEqual([id("b")])
	})

	test("only a hidden tab with the permission gets one", () => {
		expect(shouldNotify("hidden", "granted", true)).toBe(true)
		expect(shouldNotify("visible", "granted", true)).toBe(false)
		expect(shouldNotify("hidden", "default", true)).toBe(false)
		expect(shouldNotify("hidden", "denied", true)).toBe(false)
		expect(shouldNotify("hidden", null, true)).toBe(false)
	})

	test("the Settings switch turned off stops them, even with the permission", () => {
		expect(shouldNotify("hidden", "granted", false)).toBe(false)
	})
})
