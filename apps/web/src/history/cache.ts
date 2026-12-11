import type { HistoryFilter, HistoryPage, HistoryTotals } from "@damdaman/protocol"

export const STALE_MS = 30_000

export type Cached = { readonly page: HistoryPage; readonly fresh: boolean }

const pages = new Map<HistoryFilter | null, { page: HistoryPage; savedAt: number | null }>()
let totals: HistoryTotals | null = null
// The Room tells the client a match ended before it writes the match to D1, so the first answer after that may miss it.
let distrustNext = false

export const historyCache = {
	get: (filter: HistoryFilter | null, now: number): Cached | null => {
		const held = pages.get(filter)
		if (held === undefined) {
			return null
		}
		return { page: held.page, fresh: held.savedAt !== null && now - held.savedAt < STALE_MS }
	},
	totals: (): HistoryTotals | null => totals,
	save: (filter: HistoryFilter | null, page: HistoryPage, now: number) => {
		pages.set(filter, { page, savedAt: distrustNext ? null : now })
		distrustNext = false
		totals = page.totals
	},
	markStale: () => {
		for (const held of pages.values()) {
			held.savedAt = null
		}
		distrustNext = true
	},
	clear: () => {
		pages.clear()
		totals = null
		distrustNext = false
	},
}
