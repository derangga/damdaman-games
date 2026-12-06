import { describe, expect, test } from "bun:test"
import type { HistoryEntry, RoomId } from "@damdaman/protocol"
import { recentOf } from "../src/history/recent"

const entry = (n: number): HistoryEntry => ({
	roomId: `rm_${"a".repeat(25)}${String.fromCharCode(97 + n)}` as RoomId,
	mode: 16,
	preset: "klasik",
	seat: "A",
	outcome: "win",
	reason: "resign",
	opponent: null,
	turns: 10,
	startedAt: 0,
	endedAt: n,
})

describe("recentOf", () => {
	test("is empty until the first page arrives", () => {
		expect(recentOf(null, 3)).toEqual([])
	})

	test("is empty for a first page with no matches", () => {
		expect(recentOf([], 3)).toEqual([])
	})

	test("keeps fewer than the limit as they are", () => {
		const entries = [entry(0), entry(1)]
		expect(recentOf(entries, 3)).toEqual(entries)
	})

	test("keeps the first three of many, in order", () => {
		const entries = [entry(0), entry(1), entry(2), entry(3), entry(4)]
		expect(recentOf(entries, 3)).toEqual([entry(0), entry(1), entry(2)])
	})
})
