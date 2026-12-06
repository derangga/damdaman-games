import type { RoomId } from "@damdaman/protocol"
import { Option, Schema } from "effect"
import { describe, expect, test } from "bun:test"
import { Message, receive, waited } from "../src/pwa/tab-claim"
import type { Claim } from "../src/pwa/tab-claim"

const roomId = (letter: string) => `rm_${letter.repeat(26)}` as RoomId
const me = { room: roomId("a"), tab: "m" }
const say = (type: Message["type"], tab = "t", room = roomId("a")): Message => ({ type, room, tab })
const after = (claim: Claim, message: Message) => receive(claim, me, message)

describe("two tabs of one player", () => {
	test("a tab nobody answers plays", () => {
		expect(waited("checking")).toBe("mine")
		expect(waited("other")).toBe("other")
	})

	test("the tab that plays answers a new tab", () => {
		expect(after("mine", say("hello"))).toEqual({ claim: "mine", reply: "here" })
	})

	test("a new tab that hears the answer waits behind the player", () => {
		expect(after("checking", say("here")).claim).toBe("other")
		// Late: it already plays, and the server decides who keeps the seat.
		expect(after("mine", say("here")).claim).toBe("mine")
	})

	test("Play here takes the match, and the tab that had it steps aside", () => {
		expect(after("mine", say("take"))).toEqual({ claim: "other", reply: null })
		expect(after("checking", say("take")).claim).toBe("other")
		expect(after("other", say("take")).claim).toBe("other")
	})

	test("a tab that only waits never answers", () => {
		expect(after("other", say("hello")).reply).toBeNull()
		expect(after("checking", say("hello", "z")).reply).toBeNull()
	})

	test("two tabs that open together do not both play", () => {
		// "a" sorts before "m", so the tab "m" gives way and "a" plays.
		expect(after("checking", say("hello", "a")).claim).toBe("other")
		expect(after("checking", say("hello", "z")).claim).toBe("checking")
	})

	test("another room, or this tab's own message, changes nothing", () => {
		expect(after("mine", say("take", "t", roomId("b")))).toEqual({ claim: "mine", reply: null })
		expect(after("mine", say("take", me.tab))).toEqual({ claim: "mine", reply: null })
	})
})

describe("messages from the channel", () => {
	const decode = Schema.decodeUnknownOption(Message)

	test("a message with a room id decodes", () => {
		expect(Option.isSome(decode(say("take")))).toBe(true)
	})

	test("anything else is ignored", () => {
		expect(Option.isNone(decode({ type: "take", room: "not a room", tab: "t" }))).toBe(true)
		expect(Option.isNone(decode({ type: "wave", room: me.room, tab: "t" }))).toBe(true)
		expect(Option.isNone(decode("hello"))).toBe(true)
		expect(Option.isNone(decode(null))).toBe(true)
	})
})
