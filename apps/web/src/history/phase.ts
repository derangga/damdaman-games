import type { HistoryEntry } from "@damdaman/protocol"

/** What the screen shows. `entries` is null until the first page arrives, so only a first page that came back empty is "empty". */
export const phaseOf = (
	entries: ReadonlyArray<HistoryEntry> | null,
	failed: boolean,
): "loading" | "failed" | "empty" | "list" => {
	if (entries === null) {
		return failed ? "failed" : "loading"
	}
	return entries.length === 0 ? "empty" : "list"
}
