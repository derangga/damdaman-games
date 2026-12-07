import type { HistoryEntry, HistoryFilter } from "@damdaman/protocol"
import { rulesLabel as presetRulesLabel } from "../app/lobby-messages"
import { m } from "../paraglide/messages.js"
import { getLocale } from "../paraglide/runtime.js"
import type { Locale } from "../paraglide/runtime.js"

/** The tags `Intl` formats with. English keeps the 24-hour clock and "3 Dec" of en-GB. */
const FORMAT_TAGS = { en: "en-GB", id: "id-ID" } as const satisfies Record<Locale, string>

export const OUTCOME_LABELS: Record<HistoryEntry["outcome"], () => string> = {
	win: m.outcome_win,
	loss: m.outcome_loss,
	draw: m.outcome_draw,
	aborted: m.outcome_aborted,
}

/** "7 December 2026" or "7 Desember 2026". UTC, so no time zone moves the day. */
export const dateLabel = (ms: number): string =>
	new Intl.DateTimeFormat(FORMAT_TAGS[getLocale()], { dateStyle: "long", timeZone: "UTC" }).format(
		ms,
	)

/** The opponent's name, or "Deleted player" when the account is gone. */
export const opponentName = (entry: HistoryEntry): string =>
	entry.opponent?.name ?? m.history_deleted_player()

/** "vs Sekar W.", or "vs Deleted player" when the opponent's account is gone. */
export const opponentLabel = (entry: HistoryEntry): string =>
	m.history_vs({ name: opponentName(entry) })

/** "Today, 14:20", "Yesterday", or "3 Dec", in the player's time zone and language. `now` is passed in so a test can fix it. */
export const whenLabel = (endedAt: number, now: number): string => {
	const tag = FORMAT_TAGS[getLocale()]
	const ended = new Date(endedAt)
	const startOfToday = new Date(now)
	startOfToday.setHours(0, 0, 0, 0)
	if (endedAt >= startOfToday.getTime()) {
		const time = new Intl.DateTimeFormat(tag, {
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		}).format(ended)
		return m.history_today({ time })
	}
	const startOfYesterday = new Date(startOfToday)
	startOfYesterday.setDate(startOfYesterday.getDate() - 1)
	if (endedAt >= startOfYesterday.getTime()) {
		return m.history_yesterday()
	}
	return new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" }).format(ended)
}

/** "Klasik, 16 stones". */
export const rulesLabel = (entry: HistoryEntry): string =>
	presetRulesLabel(entry.preset, entry.mode)

/** "Klasik, 16 stones. Today, 14:20". */
export const detailLabel = (entry: HistoryEntry, now: number): string =>
	`${rulesLabel(entry)}. ${whenLabel(entry.endedAt, now)}`

/** The filter pills, in order. A null `filter` is all matches. `label` is a message: call it. */
export const FILTERS: ReadonlyArray<{
	readonly filter: HistoryFilter | null
	readonly label: () => string
}> = [
	{ filter: null, label: m.history_filter_all },
	{ filter: "win", label: m.history_wins },
	{ filter: "loss", label: m.history_losses },
	{ filter: "draw", label: m.history_draws },
]

const EMPTY_TITLES: Record<HistoryFilter, () => string> = {
	win: m.history_empty_win,
	loss: m.history_empty_loss,
	draw: m.history_empty_draw,
}

/** What an empty first page says: "No matches yet" for all, "No wins yet." under a filter. */
export const emptyTitle = (filter: HistoryFilter | null): string =>
	filter === null ? m.history_empty_all() : EMPTY_TITLES[filter]()
