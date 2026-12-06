import { afterEach, describe, expect, spyOn, test } from "bun:test"
import type { HistoryEntry, RoomId, UserId } from "@damdaman/protocol"
import { fetchHistory } from "../src/history/api"
import {
	detailLabel,
	opponentLabel,
	opponentName,
	rulesLabel,
	whenLabel,
} from "../src/history/format"
import { phaseOf } from "../src/history/phase"

const entry = (n: number, overrides: Partial<HistoryEntry> = {}): HistoryEntry => ({
	roomId: `rm_${"a".repeat(25)}${String.fromCharCode(97 + n)}` as RoomId,
	mode: 16,
	preset: "klasik",
	seat: "A",
	outcome: "win",
	reason: "resign",
	opponent: {
		userId: `us_${"b".repeat(26)}` as UserId,
		name: "Sekar",
		avatarUrl: null,
		connected: false,
	},
	turns: 10,
	startedAt: 0,
	endedAt: 0,
	...overrides,
})

describe("the history screen", () => {
	test("a first page with no matches is the empty state", () => {
		expect(phaseOf([], false)).toBe("empty")
	})

	test("nothing arrived yet is loading, and a failed first load is not the empty state", () => {
		expect(phaseOf(null, false)).toBe("loading")
		expect(phaseOf(null, true)).toBe("failed")
	})

	test("a list stays a list when a later page fails or the last page was empty", () => {
		expect(phaseOf([entry(0)], true)).toBe("list")
		expect(phaseOf([entry(0)], false)).toBe("list")
	})

	test("a deleted opponent shows by name", () => {
		expect(opponentLabel(entry(0))).toBe("vs Sekar")
		expect(opponentLabel(entry(1, { opponent: null }))).toBe("vs Deleted player")
		expect(opponentName(entry(0))).toBe("Sekar")
		expect(opponentName(entry(1, { opponent: null }))).toBe("Deleted player")
	})

	test("the rules label is the table cell, and the phone detail adds when it ended", () => {
		const now = new Date(2026, 11, 6, 15, 0).getTime()
		const e = entry(0, { endedAt: new Date(2026, 11, 6, 14, 20).getTime() })
		expect(rulesLabel(e)).toBe("Klasik · 16 stones")
		expect(detailLabel(e, now)).toBe("Klasik · 16 stones · Today, 14:20")
	})
})

describe("when a match ended", () => {
	const now = new Date(2026, 11, 6, 15, 0).getTime()
	test("today with the time, yesterday, then the date", () => {
		expect(whenLabel(new Date(2026, 11, 6, 14, 20).getTime(), now)).toBe("Today, 14:20")
		expect(whenLabel(new Date(2026, 11, 5, 23, 59).getTime(), now)).toBe("Yesterday")
		expect(whenLabel(new Date(2026, 11, 3, 9, 0).getTime(), now)).toBe("3 Dec")
	})
})

describe("fetchHistory", () => {
	const reply = (impl: () => Promise<Response>) =>
		spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(impl, { preconnect: fetch.preconnect }),
		)
	let fetched: ReturnType<typeof reply>
	afterEach(() => fetched.mockRestore())

	test("decodes a page and sends the cursor, encoded", async () => {
		fetched = reply(
			async () => new Response(JSON.stringify({ matches: [entry(0)], nextCursor: "5.rm_x" })),
		)
		const result = await fetchHistory("5.rm_x")
		expect(result).toMatchObject({ kind: "page", page: { nextCursor: "5.rm_x" } })
		expect(fetched).toHaveBeenCalledWith("/api/history?cursor=5.rm_x")
	})

	test("the first page has no cursor", async () => {
		fetched = reply(async () => new Response(JSON.stringify({ matches: [], nextCursor: null })))
		expect(await fetchHistory(null)).toEqual({
			kind: "page",
			page: { matches: [], nextCursor: null },
		})
		expect(fetched).toHaveBeenCalledWith("/api/history")
	})

	test("a 401 is signed out, and a 503, a bad body and a network error are unavailable", async () => {
		fetched = reply(async () => new Response('{"error":"NotSignedIn"}', { status: 401 }))
		expect(await fetchHistory(null)).toEqual({ kind: "signedOut" })
		fetched.mockRestore()
		fetched = reply(async () => new Response('{"error":"D1Failed"}', { status: 503 }))
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
		fetched.mockRestore()
		fetched = reply(async () => new Response("<html>"))
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
		fetched.mockRestore()
		fetched = reply(async () => {
			throw new TypeError("offline")
		})
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
	})
})
