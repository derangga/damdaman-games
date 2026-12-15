import { afterEach, describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { RoomId, UserId } from "@damdaman/protocol"
import { sendRating } from "../src/rating/api"
import {
	SNOOZE_MS,
	countsAsFinish,
	promptDue,
	readPrompt,
	recordDismiss,
	recordFinish,
} from "../src/rating/prompt"
import { failure, stubFetch } from "./fake-fetch"

const user = `us_${"a".repeat(26)}` as UserId
const room = (c: string) => `rm_${c.repeat(26)}` as RoomId
const DAY = 24 * 60 * 60 * 1000

const memory = () => {
	const data = new Map<string, string>()
	return {
		data,
		getItem: (key: string) => data.get(key) ?? null,
		setItem: (key: string, value: string) => void data.set(key, value),
	}
}
const due = (storage: ReturnType<typeof memory>) => promptDue(readPrompt(user, storage))

describe("the prompt", () => {
	test("is due after 3 counted matches, not after 2", () => {
		const s = memory()
		recordFinish(user, room("a"), 1, s)
		recordFinish(user, room("b"), 2, s)
		expect(due(s)).toBe(false)
		recordFinish(user, room("c"), 3, s)
		expect(due(s)).toBe(true)
	})

	test("the same online room twice counts once, and two bot games count twice", () => {
		const s = memory()
		recordFinish(user, room("a"), 1, s)
		recordFinish(user, room("a"), 2, s)
		expect(readPrompt(user, s).counted).toBe(1)
		recordFinish(user, null, 3, s)
		recordFinish(user, null, 4, s)
		expect(readPrompt(user, s).counted).toBe(3)
		expect(readPrompt(user, s).lastRoom).toBe(room("a"))
	})

	test("one dismissal waits 7 days and then a new match", () => {
		const s = memory()
		for (const at of [1, 2, 3]) {
			recordFinish(user, null, at, s)
		}
		recordDismiss(user, 10, s)
		expect(due(s)).toBe(false)
		recordFinish(user, null, 10 + SNOOZE_MS - 1, s)
		expect(due(s)).toBe(false)
		recordFinish(user, null, 10 + SNOOZE_MS, s)
		expect(due(s)).toBe(true)
	})

	test("after 7 days with no new match it is still not due", () => {
		const s = memory()
		for (const at of [1, 2, 3]) {
			recordFinish(user, null, at, s)
		}
		recordDismiss(user, 10, s)
		expect(promptDue(readPrompt(user, s))).toBe(false)
		expect(readPrompt(user, s).snoozeUntil).toBe(10 + 7 * DAY)
	})

	test("two dismissals are never due, and a third does not count past 2", () => {
		const s = memory()
		for (const at of [1, 2, 3]) {
			recordFinish(user, null, at, s)
		}
		recordDismiss(user, 10, s)
		recordDismiss(user, 11, s)
		recordDismiss(user, 12, s)
		recordFinish(user, null, 12 + 30 * DAY, s)
		expect(readPrompt(user, s).dismissals).toBe(2)
		expect(due(s)).toBe(false)
	})

	test("each player has their own count", () => {
		const s = memory()
		recordFinish(user, null, 1, s)
		expect(readPrompt(`us_${"b".repeat(26)}` as UserId, s).counted).toBe(0)
	})
})

describe("which results count", () => {
	test("wins and draws count, a loss is a win for the other seat", () => {
		expect(
			countsAsFinish({ kind: "win", winner: "B", reason: "no_stones" }, room("a"), false),
		).toBe(true)
		expect(countsAsFinish({ kind: "draw", reason: "agreed" }, null, true)).toBe(true)
	})

	test("aborted, over, no result and pass-and-play do not", () => {
		expect(countsAsFinish({ kind: "aborted" }, room("a"), false)).toBe(false)
		expect(countsAsFinish({ kind: "over" }, room("a"), false)).toBe(false)
		expect(countsAsFinish(null, room("a"), false)).toBe(false)
		expect(countsAsFinish({ kind: "draw", reason: "agreed" }, null, false)).toBe(false)
	})
})

describe("bad storage", () => {
	const throwing = {
		getItem: () => {
			throw new Error("denied")
		},
		setItem: () => {
			throw new Error("denied")
		},
	}

	test("a throwing store reads as the default state and writes do not throw", () => {
		expect(readPrompt(user, throwing).counted).toBe(0)
		expect(() => recordFinish(user, null, 1, throwing)).not.toThrow()
		expect(() => recordDismiss(user, 1, throwing)).not.toThrow()
	})

	test("bad JSON and a wrong shape read as the default state", () => {
		for (const text of ["{nope", '{"counted":"x"}', '{"counted":1,"dismissals":5}']) {
			const s = memory()
			s.data.set(`damdaman:rating:${user}`, text)
			expect(readPrompt(user, s).counted).toBe(0)
		}
	})

	test("a bad saved value is replaced by the next finish", () => {
		const s = memory()
		s.data.set(`damdaman:rating:${user}`, "{nope")
		recordFinish(user, null, 1, s)
		expect(readPrompt(user, s).counted).toBe(1)
	})
})

describe("sendRating", () => {
	let stub: ReturnType<typeof stubFetch>
	afterEach(() => stub.restore())
	const payload = { stars: 4, feedback: "ok" } as const

	test("sends the payload to POST /api/rating", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await sendRating(payload)).toBe("sent")
		expect(stub.asked[0]).toMatchObject({ method: "POST" })
		expect(stub.asked[0]!.url.pathname).toBe("/api/rating")
		expect(JSON.parse(stub.asked[0]!.body!)).toEqual(payload)
	})

	test("AlreadyRated counts as sent", async () => {
		stub = stubFetch(() => failure(Api.AlreadyRated, new Api.AlreadyRated(), 409))
		expect(await sendRating(payload)).toBe("sent")
	})

	test("the other errors and a network error fail", async () => {
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await sendRating(payload)).toBe("failed")
		stub.restore()
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await sendRating(payload)).toBe("failed")
		stub.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await sendRating(payload)).toBe("failed")
	})
})
