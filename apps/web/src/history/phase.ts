import { AsyncData } from "../net/async-data"
import type { HistoryData } from "./feed"

const shown = ({ data }: { readonly data: HistoryData }) =>
	data.entries.length === 0 ? "empty" : "list"

/** What the screen shows. A refresh in flight or one that failed keeps the list there, so only a first load shows "loading" or "failed". */
export const phaseOf = (
	list: AsyncData<HistoryData, unknown>,
): "loading" | "failed" | "empty" | "list" =>
	AsyncData.$match(list, {
		Loading: () => "loading" as const,
		Failure: () => "failed" as const,
		Refreshing: shown,
		Success: shown,
		Stale: shown,
	})
