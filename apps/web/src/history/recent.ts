import type { HistoryEntry } from "@damdaman/protocol"

/** History comes newest first. */
export const recentOf = (
	entries: ReadonlyArray<HistoryEntry> | null,
	count: number,
): ReadonlyArray<HistoryEntry> => entries?.slice(0, count) ?? []
