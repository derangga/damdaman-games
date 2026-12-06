import type { HistoryEntry } from "@damdaman/protocol"
import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "../app/router"
import { fetchHistory } from "./api"

type State = {
	/** Null until the first page arrives, so "no matches" can only be said about a first page that came back empty. */
	readonly entries: ReadonlyArray<HistoryEntry> | null
	readonly nextCursor: string | null
	readonly busy: boolean
	readonly failed: boolean
}

/** The player's history, a page at a time. The first page loads on mount, `more` loads the page after the last one. */
export const useHistory = () => {
	const navigate = useNavigate()
	const [state, setState] = useState<State>({
		entries: null,
		nextCursor: null,
		busy: true,
		failed: false,
	})

	// Refs, not state: a second click lands before the next render, and a late answer must see the latest values.
	const loading = useRef(false)
	const latest = useRef(0)

	const invalidate = useCallback(() => {
		latest.current++
	}, [])

	const fetchPage = useCallback(
		(cursor: string | null) => {
			const mine = ++latest.current
			loading.current = true
			void fetchHistory(cursor).then((result) => {
				// A newer load, or an unmount, took over: this answer is stale.
				if (mine !== latest.current) {
					return
				}
				loading.current = false
				if (result.kind === "signedOut") {
					// Replace, so Back does not return to a screen that needs a session.
					navigate("landing", { replace: true })
				} else if (result.kind === "unavailable") {
					setState((s) => ({ ...s, busy: false, failed: true }))
				} else {
					// The first page replaces what is there, so a repeated first load never doubles the list.
					setState((s) => ({
						entries:
							cursor === null
								? result.page.matches
								: [...(s.entries ?? []), ...result.page.matches],
						nextCursor: result.page.nextCursor,
						busy: false,
						failed: false,
					}))
				}
			})
		},
		[navigate],
	)

	// `busy` starts true, so the first load has nothing to set before it asks. Cleanup makes any answer in flight stale.
	useEffect(() => {
		fetchPage(null)
		return invalidate
	}, [fetchPage, invalidate])

	return {
		entries: state.entries,
		hasMore: state.nextCursor !== null,
		busy: state.busy,
		failed: state.failed,
		/** Loads the next page, or the first one again after a failed first load. A call while a load is in flight does nothing. */
		more: () => {
			if (loading.current) {
				return
			}
			setState((s) => ({ ...s, busy: true, failed: false }))
			fetchPage(state.nextCursor)
		},
	}
}
