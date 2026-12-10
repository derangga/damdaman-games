import type { HistoryFilter, HistoryPage, HistoryTotals } from "@damdaman/protocol"

/** How long a first page counts as up to date. Inside it, opening History again shows the page and asks for nothing. */
export const STALE_MS = 30_000

/** A cached first page, and whether it is still inside `STALE_MS`. */
export type Cached = { readonly page: HistoryPage; readonly fresh: boolean }

// The first page of each filter, kept for this tab and keyed by filter, so History and the lobby show the last list
// at once. `savedAt` null means "load again next time".
const pages = new Map<HistoryFilter | null, { page: HistoryPage; savedAt: number | null }>()
let totals: HistoryTotals | null = null
// The Room tells the client a match ended before it writes the match to D1, so the first answer after that may miss it.
let distrustNext = false

export const historyCache = {
	/** The last first page for `filter`, or null when it never loaded. */
	get: (filter: HistoryFilter | null, now: number): Cached | null => {
		const held = pages.get(filter)
		if (held === undefined) {
			return null
		}
		return { page: held.page, fresh: held.savedAt !== null && now - held.savedAt < STALE_MS }
	},
	/** The totals from the last page that arrived. They do not depend on the filter. */
	totals: (): HistoryTotals | null => totals,
	save: (filter: HistoryFilter | null, page: HistoryPage, now: number) => {
		pages.set(filter, { page, savedAt: distrustNext ? null : now })
		distrustNext = false
		totals = page.totals
	},
	/**
	 * A match ended: every page is missing it, so the next visit loads again. The pages still show meanwhile. The next
	 * page saved counts as old too, because it may have been read before the match reached D1.
	 */
	markStale: () => {
		for (const held of pages.values()) {
			held.savedAt = null
		}
		distrustNext = true
	},
	/** App calls it on every visit to the landing page, where every session ends. */
	clear: () => {
		pages.clear()
		totals = null
		distrustNext = false
	},
}
