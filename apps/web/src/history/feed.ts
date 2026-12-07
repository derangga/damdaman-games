import type {
	HistoryCursor,
	HistoryEntry,
	HistoryFilter,
	HistoryPage,
	HistoryTotals,
} from "@damdaman/protocol"

/** What the history screen holds. `entries` always belong to `filter`; null is "not here yet". */
export type Feed = {
	/** Null is all matches. */
	readonly filter: HistoryFilter | null
	/** Null until the first page for this filter arrives, so "no matches" is only said about a first page that came back empty. */
	readonly entries: ReadonlyArray<HistoryEntry> | null
	readonly nextCursor: HistoryCursor | null
	/** Null until the first answer. A new filter keeps it: the totals do not depend on the filter. */
	readonly totals: HistoryTotals | null
	readonly busy: boolean
	readonly failed: boolean
}

/** The state of a feed that starts loading its first page at once. */
export const startFeed = (filter: HistoryFilter | null): Feed => ({
	filter,
	entries: null,
	nextCursor: null,
	totals: null,
	busy: true,
	failed: false,
})

/** A new filter drops the list at once, so no row of the old filter shows under the new pill. */
export const withFilter = (feed: Feed, filter: HistoryFilter | null): Feed => ({
	...startFeed(filter),
	totals: feed.totals,
})

/** A page or the first page again is asked for. */
export const loading = (feed: Feed): Feed => ({ ...feed, busy: true, failed: false })

export const loadFailed = (feed: Feed): Feed => ({ ...feed, busy: false, failed: true })

/** The first page replaces what is there, so a repeated first load never doubles the list. */
export const pageArrived = (feed: Feed, cursor: HistoryCursor | null, page: HistoryPage): Feed => ({
	...feed,
	entries: cursor === null ? page.matches : [...(feed.entries ?? []), ...page.matches],
	nextCursor: page.nextCursor,
	totals: page.totals,
	busy: false,
	failed: false,
})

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
