import type {
	HistoryCursor,
	HistoryEntry,
	HistoryFilter,
	HistoryPage,
	HistoryTotals,
} from "@damdaman/protocol"
import type { Cached } from "./cache"
import { AsyncData, dataOf, fail, revalidate } from "../net/async-data"

/** The list for one filter: the first page and any pages "Load more" added. */
export type HistoryData = {
	readonly entries: ReadonlyArray<HistoryEntry>
	readonly nextCursor: HistoryCursor | null
}

/** What the history screen holds. `list` always belongs to `filter`. */
export type Feed = {
	/** Null is all matches. */
	readonly filter: HistoryFilter | null
	/** The first page, loaded again on mount and on a filter change unless the cached one is fresh. "Load more" adds to its data. */
	readonly list: AsyncData<HistoryData, "unavailable">
	/** Null until the first answer. A new filter keeps it: the totals do not depend on the filter. */
	readonly totals: HistoryTotals | null
	/** "Load more", apart from the first page, so its failure never hides the list. */
	readonly more: "idle" | "loading" | "failed"
}

const dataFrom = (page: HistoryPage): HistoryData => ({
	entries: page.matches,
	nextCursor: page.nextCursor,
})

/** What a feed shows before any answer: nothing yet, a fresh cached page as it is, or an older one while it loads again. */
const startList = (cached: Cached | null): Feed["list"] => {
	if (cached === null) {
		return AsyncData.Loading()
	}
	const data = dataFrom(cached.page)
	return cached.fresh ? AsyncData.Success({ data }) : AsyncData.Refreshing({ data })
}

/**
 * A feed for `filter`. A first page seen before shows at once. `totals` are the newest known, so they win over a cached
 * page's, which may be older.
 */
export const startFeed = (
	filter: HistoryFilter | null,
	cached: Cached | null,
	totals: HistoryTotals | null,
): Feed => ({
	filter,
	list: startList(cached),
	totals: totals ?? cached?.page.totals ?? null,
	more: "idle",
})

/** A new filter replaces the list at once, so no row of the old filter shows under the new pill. */
export const withFilter = (feed: Feed, filter: HistoryFilter | null, cached: Cached | null): Feed =>
	startFeed(filter, cached, feed.totals)

/** The first page again, after a failure. The list there stays. */
export const reloading = (feed: Feed): Feed => ({
	...feed,
	list: revalidate(feed.list),
	more: "idle",
})

/** The first page replaces what is there, so a repeated first load never doubles the list. */
export const firstArrived = (feed: Feed, page: HistoryPage): Feed => ({
	...feed,
	list: AsyncData.Success({ data: dataFrom(page) }),
	totals: page.totals,
	more: "idle",
})

export const firstFailed = (feed: Feed): Feed => ({ ...feed, list: fail(feed.list, "unavailable") })

/** "Load more" works only on a list that is up to date, because a refresh replaces the list and its cursor. */
export const canLoadMore = (feed: Feed): boolean =>
	AsyncData.$is("Success")(feed.list) &&
	feed.list.data.nextCursor !== null &&
	feed.more !== "loading"

export const moreLoading = (feed: Feed): Feed => ({ ...feed, more: "loading" })

export const moreArrived = (feed: Feed, page: HistoryPage): Feed => {
	const data = dataOf(feed.list)
	if (data === null) {
		return feed
	}
	return {
		...feed,
		list: AsyncData.Success({
			data: { entries: [...data.entries, ...page.matches], nextCursor: page.nextCursor },
		}),
		totals: page.totals,
		more: "idle",
	}
}

export const moreFailed = (feed: Feed): Feed => ({ ...feed, more: "failed" })

/**
 * Tells the latest request from the ones it replaced. Every request calls `next`; an answer lands only if `isLatest`
 * still holds for its number. Asking for a new filter is a new request, so an answer for the old filter never lands,
 * whatever order the answers come in.
 */
export const createGate = () => {
	let latest = 0
	return {
		next: () => ++latest,
		isLatest: (request: number) => request === latest,
	}
}
