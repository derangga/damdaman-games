import type {
	HistoryCursor,
	HistoryEntry,
	HistoryFilter,
	HistoryPage,
	HistoryTotals,
} from "@damdaman/protocol"
import type { Cached } from "./cache"
import { AsyncData, dataOf, fail, revalidate } from "../net/async-data"

export type HistoryData = {
	readonly entries: ReadonlyArray<HistoryEntry>
	readonly nextCursor: HistoryCursor | null
}

export type Feed = {
	readonly filter: HistoryFilter | null
	readonly list: AsyncData<HistoryData, "unavailable">
	/** A new filter keeps them: totals do not depend on the filter. */
	readonly totals: HistoryTotals | null
	/** Apart from the first page, so a failed "Load more" never hides the list. */
	readonly more: "idle" | "loading" | "failed"
}

const dataFrom = (page: HistoryPage): HistoryData => ({
	entries: page.matches,
	nextCursor: page.nextCursor,
})

const startList = (cached: Cached | null): Feed["list"] => {
	if (cached === null) {
		return AsyncData.Loading()
	}
	const data = dataFrom(cached.page)
	return cached.fresh ? AsyncData.Success({ data }) : AsyncData.Refreshing({ data })
}

/** `totals` win over the cached page's, which may be older. */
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

/** Replaces the list at once, so no row of the old filter shows under the new pill. */
export const withFilter = (feed: Feed, filter: HistoryFilter | null, cached: Cached | null): Feed =>
	startFeed(filter, cached, feed.totals)

export const reloading = (feed: Feed): Feed => ({
	...feed,
	list: revalidate(feed.list),
	more: "idle",
})

/** Replaces, not appends, so a repeated first load never doubles the list. */
export const firstArrived = (feed: Feed, page: HistoryPage): Feed => ({
	...feed,
	list: AsyncData.Success({ data: dataFrom(page) }),
	totals: page.totals,
	more: "idle",
})

export const firstFailed = (feed: Feed): Feed => ({ ...feed, list: fail(feed.list, "unavailable") })

/** Only on an up-to-date list, because a refresh replaces the list and its cursor. */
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

/** An answer lands only if no newer request started, whatever order the answers come in. */
export const createGate = () => {
	let latest = 0
	return {
		next: () => ++latest,
		isLatest: (request: number) => request === latest,
	}
}
