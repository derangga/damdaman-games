import type { HistoryCursor, HistoryFilter } from "@damdaman/protocol"
import { createSignal, onSettled } from "solid-js"
import { useNavigate } from "../app/router"
import { dataOf } from "../net/async-data"
import { fetchHistory } from "./api"
import { historyCache } from "./cache"
import type { Cached } from "./cache"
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
} from "./feed"

/**
 * The player's history, a page at a time. The first page loads on mount, showing the last one seen at once, and a
 * page cached less than `STALE_MS` ago is not asked for again. `loadMore` loads the page after the last one, and
 * `setFilter` starts again from the first page with another filter. `filter` null is all matches.
 */
export const useHistory = () => {
	const navigate = useNavigate()
	const firstCached = historyCache.get(null, Date.now())
	const [feed, setFeed] = createSignal(startFeed(null, firstCached, historyCache.totals()))

	// Plain variables, not signals: a second click lands before a write is visible, and a late answer must see the latest values.
	let busy = false
	let filterValue: HistoryFilter | null = null
	const gate = createGate()

	const fetchPage = (cursor: HistoryCursor | null) => {
		const mine = gate.next()
		const filter = filterValue
		busy = true
		void fetchHistory(cursor, filter).then((result) => {
			// A newer load (another filter too), or an unmount, took over: this answer is stale.
			if (!gate.isLatest(mine)) {
				return
			}
			busy = false
			if (result.kind === "signedOut") {
				// Replace, so Back does not return to a screen that needs a session.
				navigate("landing", { replace: true })
			} else if (result.kind === "unavailable") {
				setFeed(cursor === null ? firstFailed : moreFailed)
			} else if (cursor === null) {
				historyCache.save(filter, result.page, Date.now())
				setFeed((f) => firstArrived(f, result.page))
			} else {
				setFeed((f) => moreArrived(f, result.page))
			}
		})
	}

	/** Loads the first page, unless the cached one is fresh. Then any load in flight is dropped, so it cannot replace it. */
	const loadFirst = (cached: Cached | null) => {
		if (cached?.fresh) {
			gate.next()
			busy = false
		} else {
			fetchPage(null)
		}
	}

	// Cleanup makes any answer in flight stale, so one that lands after the session ended never refills the cache.
	onSettled(() => {
		loadFirst(firstCached)
		return () => {
			gate.next()
		}
	})

	return {
		list: () => feed().list,
		/** The rows to show, or null before the first page. */
		entries: () => dataOf(feed().list)?.entries ?? null,
		totals: () => feed().totals,
		filter: () => feed().filter,
		hasMore: () => (dataOf(feed().list)?.nextCursor ?? null) !== null,
		canLoadMore: () => canLoadMore(feed()),
		moreStatus: () => feed().more,
		/** Loads the next page. A call while a load is in flight, or while the list is not up to date, does nothing. */
		loadMore: () => {
			if (busy || !canLoadMore(feed())) {
				return
			}
			const cursor = dataOf(feed().list)?.nextCursor ?? null
			setFeed(moreLoading)
			fetchPage(cursor)
		},
		/** Loads the first page again after it failed. The list there stays until the answer. */
		retry: () => {
			if (busy) {
				return
			}
			setFeed(reloading)
			fetchPage(null)
		},
		/** Shows the last first page for `filter`, or nothing, and loads it again unless it is fresh. A load in flight for the old filter is dropped, so its answer never shows. */
		setFilter: (filter: HistoryFilter | null) => {
			if (filter === filterValue) {
				return
			}
			filterValue = filter
			const cached = historyCache.get(filter, Date.now())
			setFeed((f) => withFilter(f, filter, cached))
			loadFirst(cached)
		},
	}
}
