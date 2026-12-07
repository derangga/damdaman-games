import type { HistoryCursor, HistoryFilter } from "@damdaman/protocol"
import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "../app/router"
import { fetchHistory } from "./api"
import { createGate, loadFailed, loading, pageArrived, startFeed, withFilter } from "./feed"

/**
 * The player's history, a page at a time. The first page loads on mount, `more` loads the page after the last one,
 * and `setFilter` starts again from the first page with another filter. `filter` null is all matches.
 */
export const useHistory = () => {
	const navigate = useNavigate()
	const [feed, setFeed] = useState(() => startFeed(null))

	// Refs, not state: a second click lands before the next render, and a late answer must see the latest values.
	const busy = useRef(false)
	const filterRef = useRef<HistoryFilter | null>(null)
	const [gate] = useState(createGate)

	const fetchPage = useCallback(
		(cursor: HistoryCursor | null) => {
			const mine = gate.next()
			busy.current = true
			void fetchHistory(cursor, filterRef.current).then((result) => {
				// A newer load (another filter too), or an unmount, took over: this answer is stale.
				if (!gate.isLatest(mine)) {
					return
				}
				busy.current = false
				if (result.kind === "signedOut") {
					// Replace, so Back does not return to a screen that needs a session.
					navigate("landing", { replace: true })
				} else if (result.kind === "unavailable") {
					setFeed(loadFailed)
				} else {
					setFeed((f) => pageArrived(f, cursor, result.page))
				}
			})
		},
		[gate, navigate],
	)

	// `busy` starts true, so the first load has nothing to set before it asks. Cleanup makes any answer in flight stale.
	useEffect(() => {
		fetchPage(null)
		return () => {
			gate.next()
		}
	}, [fetchPage, gate])

	return {
		entries: feed.entries,
		totals: feed.totals,
		filter: feed.filter,
		hasMore: feed.nextCursor !== null,
		busy: feed.busy,
		failed: feed.failed,
		/** Loads the next page, or the first one again after a failed first load. A call while a load is in flight does nothing. */
		more: () => {
			if (busy.current) {
				return
			}
			setFeed(loading)
			fetchPage(feed.nextCursor)
		},
		/** Drops the list and loads the first page for `filter`. A load in flight for the old filter is dropped, so its answer never shows. */
		setFilter: (filter: HistoryFilter | null) => {
			if (filter === filterRef.current) {
				return
			}
			filterRef.current = filter
			setFeed((f) => withFilter(f, filter))
			fetchPage(null)
		},
	}
}
