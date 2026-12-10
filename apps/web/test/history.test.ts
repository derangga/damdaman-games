import { afterEach, describe, expect, test } from "bun:test"
import { Api, HistoryPage } from "@damdaman/protocol"
import type { HistoryCursor, HistoryEntry, RoomId, UserId } from "@damdaman/protocol"
import { Schema } from "effect"
import { fetchHistory } from "../src/history/api"
import { historyCache, STALE_MS } from "../src/history/cache"
import {
	canLoadMore,
	createGate,
	firstArrived,
	firstFailed,
	moreArrived,
	moreFailed,
	moreLoading,
	reloading,
	startFeed,
	withFilter,
} from "../src/history/feed"
import type { Feed } from "../src/history/feed"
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
import { AsyncData, dataOf, fail, revalidate } from "../src/net/async-data"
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
	const data = (entries: ReadonlyArray<HistoryEntry>) => ({ entries, nextCursor: null })

	test("a first page with no matches is the empty state", () => {
		expect(phaseOf(AsyncData.Success({ data: data([]) }))).toBe("empty")
	})

	test("nothing arrived yet is loading, and a failed first load is not the empty state", () => {
		expect(phaseOf(AsyncData.Loading())).toBe("loading")
		expect(phaseOf(AsyncData.Failure({ error: "unavailable" }))).toBe("failed")
	})

	test("a list stays a list while it loads again and after that load failed", () => {
		expect(phaseOf(AsyncData.Refreshing({ data: data([entry(0)]) }))).toBe("list")
		expect(phaseOf(AsyncData.Stale({ data: data([entry(0)]), error: "unavailable" }))).toBe("list")
		expect(phaseOf(AsyncData.Success({ data: data([entry(0)]) }))).toBe("list")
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

describe("async data", () => {
	const loaded = AsyncData.Success({ data: 1 })

	test("loading again keeps the data, and a failure with none loads from scratch", () => {
		expect(revalidate(loaded)).toEqual(AsyncData.Refreshing({ data: 1 }))
		expect(revalidate(AsyncData.Stale({ data: 1, error: "x" }))).toEqual(
			AsyncData.Refreshing({ data: 1 }),
		)
		expect(revalidate(AsyncData.Failure({ error: "x" }))).toEqual(AsyncData.Loading())
	})

	test("a load in flight is not started again", () => {
		const refreshing = AsyncData.Refreshing({ data: 1 })
		expect(revalidate(refreshing)).toBe(refreshing)
		const loading = AsyncData.Loading()
		expect(revalidate(loading)).toBe(loading)
	})

	test("a failure keeps the data it had as stale, and with none it is a failure", () => {
		expect(fail(AsyncData.Refreshing({ data: 1 }), "x")).toEqual(
			AsyncData.Stale({ data: 1, error: "x" }),
		)
		expect(fail(AsyncData.Loading(), "x")).toEqual(AsyncData.Failure({ error: "x" }))
	})

	test("only loading and failure have no data", () => {
		expect(dataOf(AsyncData.Loading())).toBeNull()
		expect(dataOf(AsyncData.Failure({ error: "x" }))).toBeNull()
		expect(dataOf(AsyncData.Stale({ data: 1, error: "x" }))).toBe(1)
		expect(dataOf(loaded)).toBe(1)
	})
})

describe("the history feed", () => {
	const entriesOf = (feed: Feed) => dataOf(feed.list)?.entries ?? null
	const fresh = () => startFeed(null, null, null)
	const older = (page: HistoryPage) => ({ page, fresh: false })

	test("with nothing seen before, the feed is loading, and totals show only after the first answer", () => {
		expect(fresh().list).toEqual(AsyncData.Loading())
		expect(fresh().totals).toBeNull()
		expect(firstArrived(fresh(), pageOf([], null)).totals).toEqual(totals)
	})

	test("a first page seen before shows at once, with its totals, while it loads again", () => {
		const feed = startFeed(null, older(pageOf([entry(0)], cursorOf(1))), null)
		expect(feed.list).toEqual(
			AsyncData.Refreshing({ data: { entries: [entry(0)], nextCursor: cursorOf(1) } }),
		)
		expect(feed.totals).toEqual(totals)
		expect(phaseOf(feed.list)).toBe("list")
	})

	test("a fresh cached page shows as up to date, and an older one shows while it loads again", () => {
		const page = pageOf([entry(0)], null)
		expect(AsyncData.$is("Success")(startFeed(null, { page, fresh: true }, null).list)).toBe(true)
		expect(AsyncData.$is("Refreshing")(startFeed(null, { page, fresh: false }, null).list)).toBe(
			true,
		)
	})

	test("the newest totals win over a cached page's older ones", () => {
		const before = { win: 1, loss: 0, draw: 0 }
		const feed = startFeed(null, older({ ...pageOf([entry(0)], null), totals: before }), totals)
		expect(feed.totals).toEqual(totals)
		expect(startFeed(null, older({ ...pageOf([], null), totals: before }), null).totals).toEqual(
			before,
		)
	})

	test("a new filter never shows the old rows, keeps the totals, and shows its own last page if any", () => {
		const all = firstArrived(fresh(), pageOf([entry(0), entry(1)], cursorOf(5)))
		const wins = withFilter(all, "win", null)
		expect(wins).toMatchObject({ filter: "win", list: AsyncData.Loading(), totals, more: "idle" })
		const seen = withFilter(all, "win", older(pageOf([entry(2)], null)))
		expect(entriesOf(seen)).toEqual([entry(2)])
		expect(AsyncData.$is("Refreshing")(seen.list)).toBe(true)
	})

	test("the first page replaces the list and a later page adds to it", () => {
		const first = firstArrived(fresh(), pageOf([entry(0)], cursorOf(1)))
		expect(entriesOf(firstArrived(first, pageOf([entry(1)], null)))).toEqual([entry(1)])
		const more = moreArrived(moreLoading(first), pageOf([entry(1)], null))
		expect(entriesOf(more)).toEqual([entry(0), entry(1)])
		expect(dataOf(more.list)?.nextCursor).toBeNull()
		expect(more.more).toBe("idle")
	})

	test("a failed refresh keeps the list as stale, and trying again keeps it while it loads", () => {
		const stale = firstFailed(startFeed(null, older(pageOf([entry(0)], null)), null))
		expect(stale.list).toEqual(
			AsyncData.Stale({ data: { entries: [entry(0)], nextCursor: null }, error: "unavailable" }),
		)
		expect(phaseOf(stale.list)).toBe("list")
		expect(AsyncData.$is("Refreshing")(reloading(stale).list)).toBe(true)
	})

	test("a failed first load for a filter is failed, not empty, and trying again loads", () => {
		const failed = firstFailed(withFilter(fresh(), "draw", null))
		expect(phaseOf(failed.list)).toBe("failed")
		expect(reloading(failed).list).toEqual(AsyncData.Loading())
	})

	test("load more waits for an up-to-date list, a next page and no other page in flight", () => {
		const cached = startFeed(null, older(pageOf([entry(0)], cursorOf(1))), null)
		expect(canLoadMore(cached)).toBe(false)
		const first = firstArrived(cached, pageOf([entry(0)], cursorOf(1)))
		expect(canLoadMore(first)).toBe(true)
		expect(canLoadMore(moreLoading(first))).toBe(false)
		expect(canLoadMore(moreFailed(moreLoading(first)))).toBe(true)
		expect(canLoadMore(firstFailed(reloading(first)))).toBe(false)
		expect(canLoadMore(firstArrived(fresh(), pageOf([entry(0)], null)))).toBe(false)
	})

	test("a failed later page keeps the list as it is", () => {
		const first = firstArrived(fresh(), pageOf([entry(0)], cursorOf(1)))
		const failed = moreFailed(moreLoading(first))
		expect(failed.more).toBe("failed")
		expect(failed.list).toEqual(first.list)
	})
})

describe("the history cache", () => {
	afterEach(() => historyCache.clear())

	test("keeps the first page per filter and the latest totals, and clearing forgets both", () => {
		historyCache.save(null, pageOf([entry(0)], null), 0)
		historyCache.save(
			"win",
			{ ...pageOf([entry(1)], null), totals: { win: 13, loss: 5, draw: 2 } },
			0,
		)
		expect(historyCache.get(null, 0)?.page.matches).toEqual([entry(0)])
		expect(historyCache.get("win", 0)?.page.matches).toEqual([entry(1)])
		expect(historyCache.get("loss", 0)).toBeNull()
		expect(historyCache.totals()).toEqual({ win: 13, loss: 5, draw: 2 })
		historyCache.clear()
		expect(historyCache.get(null, 0)).toBeNull()
		expect(historyCache.totals()).toBeNull()
	})

	test("a page is fresh for STALE_MS after it arrived, and a match that ended makes every page stale", () => {
		const saved = 1_000_000
		historyCache.save(null, pageOf([entry(0)], null), saved)
		historyCache.save("win", pageOf([entry(0)], null), saved)
		expect(historyCache.get(null, saved + STALE_MS - 1)?.fresh).toBe(true)
		expect(historyCache.get(null, saved + STALE_MS)?.fresh).toBe(false)
		historyCache.markStale()
		expect(historyCache.get(null, saved)).toMatchObject({
			fresh: false,
			page: { matches: [entry(0)] },
		})
		expect(historyCache.get("win", saved)?.fresh).toBe(false)
	})

	test("the first page saved after a match ended counts as old, since it may miss the match, and the next one is fresh", () => {
		historyCache.markStale()
		historyCache.save(null, pageOf([], null), 0)
		expect(historyCache.get(null, 0)?.fresh).toBe(false)
		historyCache.save(null, pageOf([entry(0)], null), 0)
		expect(historyCache.get(null, 0)?.fresh).toBe(true)
	})
})

describe("the latest request", () => {
	/** The hook's loop: every request takes a number, and its answer lands on the feed only if it is still the latest. */
	const run = (answerOrder: ReadonlyArray<"all" | "wins">) => {
		const gate = createGate()
		let feed = startFeed(null, null, null)
		const allRequest = gate.next()
		feed = withFilter(feed, "win", null)
		const winsRequest = gate.next()
		const answers = {
			all: () =>
				gate.isLatest(allRequest) &&
				(feed = firstArrived(feed, pageOf([entry(0, { outcome: "loss" })], null))),
			wins: () =>
				gate.isLatest(winsRequest) && (feed = firstArrived(feed, pageOf([entry(1)], null))),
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
			const rows = dataOf(feed.list)?.entries ?? []
			expect(rows.every((e) => e.outcome === "win")).toBe(true)
		}
		expect(dataOf(run(["wins", "all"]).list)?.entries).toEqual([entry(1)])
	})

	test("a request made after the unmount cleanup is stale too", () => {
		const gate = createGate()
		const mine = gate.next()
		gate.next()
		expect(gate.isLatest(mine)).toBe(false)
	})
})
