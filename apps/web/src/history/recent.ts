import type { HistoryEntry } from "@damdaman/protocol"

/** The newest `count` matches, or none while the first page has not arrived. History comes newest first. */
export const recentOf = (
	entries: ReadonlyArray<HistoryEntry> | null,
	count: number,
): ReadonlyArray<HistoryEntry> => entries?.slice(0, count) ?? []
