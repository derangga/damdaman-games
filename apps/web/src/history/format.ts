import type { HistoryEntry, HistoryFilter, MatchSetup } from "@damdaman/protocol"

const PRESET_NAMES: Record<MatchSetup["preset"], string> = {
	klasik: "Klasik",
	"wajib-makan": "Wajib makan",
	"raja-terbang": "Raja terbang",
	custom: "Custom",
}

export const OUTCOME_LABELS: Record<HistoryEntry["outcome"], string> = {
	win: "Win",
	loss: "Loss",
	draw: "Draw",
	aborted: "Aborted",
}

/** The opponent's name, or "Deleted player" when the account is gone. */
export const opponentName = (entry: HistoryEntry): string =>
	entry.opponent?.name ?? "Deleted player"

/** "vs Sekar W.", or "vs Deleted player" when the opponent's account is gone. */
export const opponentLabel = (entry: HistoryEntry): string => `vs ${opponentName(entry)}`

/** "Today, 14:20", "Yesterday", or "3 Dec", in the player's time zone. `now` is passed in so a test can fix it. */
export const whenLabel = (endedAt: number, now: number): string => {
	const ended = new Date(endedAt)
	const startOfToday = new Date(now)
	startOfToday.setHours(0, 0, 0, 0)
	if (endedAt >= startOfToday.getTime()) {
		return `Today, ${ended.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`
	}
	const startOfYesterday = new Date(startOfToday)
	startOfYesterday.setDate(startOfYesterday.getDate() - 1)
	if (endedAt >= startOfYesterday.getTime()) {
		return "Yesterday"
	}
	return ended.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
}

/** "Klasik · 16 stones". */
export const rulesLabel = (entry: HistoryEntry): string =>
	`${PRESET_NAMES[entry.preset]} · ${entry.mode} stones`

/** "Klasik · 16 stones · Today, 14:20". */
export const detailLabel = (entry: HistoryEntry, now: number): string =>
	`${rulesLabel(entry)} · ${whenLabel(entry.endedAt, now)}`

/** The filter pills, in order. A null `filter` is all matches. */
export const FILTERS: ReadonlyArray<{
	readonly filter: HistoryFilter | null
	readonly label: string
}> = [
	{ filter: null, label: "All" },
	{ filter: "win", label: "Wins" },
	{ filter: "loss", label: "Losses" },
	{ filter: "draw", label: "Draws" },
]

const EMPTY_TITLES: Record<HistoryFilter, string> = {
	win: "No wins yet.",
	loss: "No losses yet.",
	draw: "No draws yet.",
}

/** What an empty first page says: "No matches yet" for all, "No wins yet." under a filter. */
export const emptyTitle = (filter: HistoryFilter | null): string =>
	filter === null ? "No matches yet" : EMPTY_TITLES[filter]
