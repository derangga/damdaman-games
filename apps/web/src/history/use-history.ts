import type { HistoryCursor, HistoryFilter } from "@damdaman/protocol"
import { createSignal, onSettled } from "solid-js"
import { useNavigate } from "../app/router"
import { fetchHistory } from "./api"
import { createGate, loadFailed, loading, pageArrived, startFeed, withFilter } from "./feed"

/**
 * The player's history, a page at a time. The first page loads on mount, `more` loads the page after the last one,
 * and `setFilter` starts again from the first page with another filter. `filter` null is all matches.
 */
export const useHistory = () => {
	const navigate = useNavigate()
	const [feed, setFeed] = createSignal(startFeed(null))

	// Plain variables, not signals: a second click lands before a write is visible, and a late answer must see the latest values.
	let busy = false
	let filterValue: HistoryFilter | null = null
	const gate = createGate()

	const fetchPage = (cursor: HistoryCursor | null) => {
		const mine = gate.next()
		busy = true
		void fetchHistory(cursor, filterValue).then((result) => {
			// A newer load (another filter too), or an unmount, took over: this answer is stale.
			if (!gate.isLatest(mine)) {
				return
			}
			busy = false
			if (result.kind === "signedOut") {
				// Replace, so Back does not return to a screen that needs a session.
				navigate("landing", { replace: true })
			} else if (result.kind === "unavailable") {
				setFeed(loadFailed)
			} else {
				setFeed((f) => pageArrived(f, cursor, result.page))
			}
		})
	}

	// `busy` starts true, so the first load has nothing to set before it asks. Cleanup makes any answer in flight stale.
	onSettled(() => {
		fetchPage(null)
		return () => {
			gate.next()
		}
	})

	return {
		entries: () => feed().entries,
		totals: () => feed().totals,
		filter: () => feed().filter,
		hasMore: () => feed().nextCursor !== null,
		busy: () => feed().busy,
		failed: () => feed().failed,
		/** Loads the next page, or the first one again after a failed first load. A call while a load is in flight does nothing. */
		more: () => {
			if (busy) {
				return
			}
			const cursor = feed().nextCursor
			setFeed(loading)
			fetchPage(cursor)
		},
		/** Drops the list and loads the first page for `filter`. A load in flight for the old filter is dropped, so its answer never shows. */
		setFilter: (filter: HistoryFilter | null) => {
			if (filter === filterValue) {
				return
			}
			filterValue = filter
			setFeed((f) => withFilter(f, filter))
			fetchPage(null)
		},
	}
}
