import { afterEach, describe, expect, test } from "bun:test"
import { Api, HistoryPage } from "@damdaman/protocol"
import type { HistoryCursor, HistoryEntry, RoomId, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import { fetchHistory } from "../src/history/api"
import {
	createGate,
	loadFailed,
	loading,
	pageArrived,
	startFeed,
	withFilter,
} from "../src/history/feed"
import {
	detailLabel,
	emptyTitle,
	FILTERS,
	opponentLabel,
	opponentName,
	rulesLabel,
	whenLabel,
} from "../src/history/format"
import { phaseOf } from "../src/history/phase"
import { failure, stubFetch } from "./fake-fetch"
import { inLocale, LOCALES } from "./locale"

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

const totals = { win: 12, loss: 5, draw: 2 }
const cursorOf = (n: number): HistoryCursor => [n, ".", entry(n).roomId]
const pageOf = (
	matches: ReadonlyArray<HistoryEntry>,
	nextCursor: HistoryCursor | null,
): HistoryPage => ({
	matches,
	nextCursor,
	totals,
})
/** The page as the Worker sends it: the cursor is its `?cursor=` text. */
const wire = (page: HistoryPage) => Response.json(Schema.encodeSync(HistoryPage)(page))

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
		expect(inLocale("id", () => opponentLabel(entry(1, { opponent: null })))).toBe(
			"lawan Pemain yang dihapus",
		)
	})

	test("the rules label is the table cell, and the phone detail adds when it ended", () => {
		const now = new Date(2026, 11, 6, 15, 0).getTime()
		const e = entry(0, { endedAt: new Date(2026, 11, 6, 14, 20).getTime() })
		expect(rulesLabel(e)).toBe("Klasik, 16 stones")
		expect(detailLabel(e, now)).toBe("Klasik, 16 stones. Today, 14:20")
		expect(inLocale("id", () => detailLabel(e, now))).toBe("Klasik, 16 bidak. Hari ini, 14.20")
	})
})

describe("when a match ended", () => {
	const now = new Date(2026, 11, 6, 15, 0).getTime()
	const ended = {
		today: new Date(2026, 11, 6, 14, 20).getTime(),
		yesterday: new Date(2026, 11, 5, 23, 59).getTime(),
		older: new Date(2026, 11, 3, 9, 0).getTime(),
	}
	const labels = {
		en: { today: "Today, 14:20", yesterday: "Yesterday", older: "3 Dec" },
		id: { today: "Hari ini, 14.20", yesterday: "Kemarin", older: "3 Des" },
	} as const

	test("today with the time, yesterday, then the date, in each language", () => {
		for (const locale of LOCALES) {
			for (const when of ["today", "yesterday", "older"] as const) {
				expect(inLocale(locale, () => whenLabel(ended[when], now))).toBe(labels[locale][when])
			}
		}
	})

	test("a match from the first minute of today is still today, and from the last of yesterday is not", () => {
		const midnight = new Date(2026, 11, 6, 0, 0).getTime()
		expect(whenLabel(midnight, now)).toBe("Today, 00:00")
		expect(whenLabel(midnight - 1, now)).toBe("Yesterday")
	})
})

describe("fetchHistory", () => {
	let stub: ReturnType<typeof stubFetch>
	afterEach(() => stub.restore())
	const lastQuery = () => stub.asked.at(-1)!.url.search

	test("decodes a page and sends the cursor, encoded", async () => {
		const next = cursorOf(5)
		stub = stubFetch(() => wire(pageOf([entry(0)], next)))
		const result = await fetchHistory(cursorOf(3))
		expect(result).toMatchObject({ kind: "page", page: { nextCursor: next } })
		expect(stub.asked[0]!.url.pathname).toBe("/api/history")
		expect(lastQuery()).toBe(`?cursor=3.${entry(3).roomId}`)
	})

	test("the first page has no cursor", async () => {
		stub = stubFetch(() => wire(pageOf([], null)))
		expect(await fetchHistory(null)).toEqual({ kind: "page", page: pageOf([], null) })
		expect(lastQuery()).toBe("")
	})

	test("a filter is sent as outcome, with or without a cursor", async () => {
		stub = stubFetch(() => wire(pageOf([], null)))
		await fetchHistory(null, "win")
		expect(lastQuery()).toBe("?outcome=win")
		await fetchHistory(cursorOf(3), "loss")
		expect(new URLSearchParams(lastQuery()).get("outcome")).toBe("loss")
		expect(new URLSearchParams(lastQuery()).get("cursor")).toBe(`3.${entry(3).roomId}`)
	})

	test("a page with no totals is unavailable", async () => {
		stub = stubFetch(() => Response.json({ matches: [], nextCursor: null }))
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
	})

	test("a 401 is signed out, and a 503, a bad body and a network error are unavailable", async () => {
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await fetchHistory(null)).toEqual({ kind: "signedOut" })
		stub.restore()
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
		stub.restore()
		stub = stubFetch(() => new Response("<html>"))
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
		stub.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await fetchHistory(null)).toEqual({ kind: "unavailable" })
	})
})

describe("the filters", () => {
	test("the pills are All, Wins, Losses and Draws, and All is no filter", () => {
		const pills = (locale: "en" | "id") =>
			inLocale(locale, () => FILTERS.map(({ filter, label }) => ({ filter, label: label() })))
		expect(pills("en")).toEqual([
			{ filter: null, label: "All" },
			{ filter: "win", label: "Wins" },
			{ filter: "loss", label: "Losses" },
			{ filter: "draw", label: "Draws" },
		])
		expect(pills("id").map((pill) => pill.label)).toEqual(["Semua", "Menang", "Kalah", "Seri"])
	})

	test("an empty filter says what is missing, and all says no matches", () => {
		expect(emptyTitle(null)).toBe("No matches yet")
		expect(emptyTitle("win")).toBe("No wins yet.")
		expect(emptyTitle("loss")).toBe("No losses yet.")
		expect(emptyTitle("draw")).toBe("No draws yet.")
		expect(inLocale("id", () => emptyTitle(null))).toBe("Belum ada pertandingan")
		expect(inLocale("id", () => emptyTitle("win"))).toBe("Belum ada kemenangan.")
	})
})

describe("the history feed", () => {
	test("a new filter drops the list but keeps the totals, and starts loading", () => {
		const all = pageArrived(startFeed(null), null, pageOf([entry(0), entry(1)], cursorOf(5)))
		const wins = withFilter(all, "win")
		expect(wins).toMatchObject({
			filter: "win",
			entries: null,
			nextCursor: null,
			totals,
			busy: true,
			failed: false,
		})
		expect(phaseOf(wins.entries, wins.failed)).toBe("loading")
	})

	test("totals show only after the first answer", () => {
		expect(startFeed(null).totals).toBeNull()
		expect(pageArrived(startFeed(null), null, pageOf([], null)).totals).toEqual(totals)
	})

	test("the first page replaces the list and a later page adds to it", () => {
		const first = pageArrived(startFeed(null), null, pageOf([entry(0)], cursorOf(1)))
		const again = pageArrived(first, null, pageOf([entry(1)], null))
		expect(again.entries).toEqual([entry(1)])
		const more = pageArrived(first, cursorOf(1), pageOf([entry(1)], null))
		expect(more.entries).toEqual([entry(0), entry(1)])
		expect(more.nextCursor).toBeNull()
	})

	test("a failed first load for a filter is failed, not empty, and trying again loads", () => {
		const failed = loadFailed(withFilter(startFeed(null), "draw"))
		expect(phaseOf(failed.entries, failed.failed)).toBe("failed")
		expect(loading(failed)).toMatchObject({ busy: true, failed: false })
	})
})

describe("the latest request", () => {
	/** The hook's loop: every request takes a number, and its answer lands on the feed only if it is still the latest. */
	const run = (answerOrder: ReadonlyArray<"all" | "wins">) => {
		const gate = createGate()
		let feed = startFeed(null)
		const allRequest = gate.next()
		feed = withFilter(feed, "win")
		const winsRequest = gate.next()
		const answers = {
			all: () =>
				gate.isLatest(allRequest) &&
				(feed = pageArrived(feed, null, pageOf([entry(0, { outcome: "loss" })], null))),
			wins: () =>
				gate.isLatest(winsRequest) && (feed = pageArrived(feed, null, pageOf([entry(1)], null))),
		}
		for (const which of answerOrder) {
			answers[which]()
		}
		return feed
	}

	test("an answer for the old filter never lands, in either order", () => {
		for (const order of [["all", "wins"], ["wins", "all"], ["all"]] as const) {
			const feed = run(order)
			expect(feed.filter).toBe("win")
			expect(feed.entries === null || feed.entries.every((e) => e.outcome === "win")).toBe(true)
		}
		expect(run(["wins", "all"]).entries).toEqual([entry(1)])
	})

	test("a request made after the unmount cleanup is stale too", () => {
		const gate = createGate()
		const mine = gate.next()
		gate.next()
		expect(gate.isLatest(mine)).toBe(false)
	})
})
