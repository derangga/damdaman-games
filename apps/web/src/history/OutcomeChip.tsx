import type { HistoryEntry } from "@damdaman/protocol"
import { For, Show } from "solid-js"
import "../app/history.css"
import { OUTCOME_LABELS } from "./format"

/** Icons from docs/design/screens/History.dc.html. A match that never finished has none. */
const PATHS = {
	win: {
		width: 2.2,
		d: ["M8 4h8v5a4 4 0 0 1-8 0z", "M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8"],
	},
	loss: { width: 3, d: ["M6 6l12 12M18 6 6 18"] },
	draw: { width: 3, d: ["M6 10h12M6 14h12"] },
	aborted: null,
}

export const OutcomeIcon = (props: { outcome: HistoryEntry["outcome"] }) => (
	<Show when={PATHS[props.outcome]}>
		{(paths) => (
			<svg
				width="18"
				height="18"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width={paths().width}
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<For each={paths().d}>{(d) => <path d={d} />}</For>
			</svg>
		)}
	</Show>
)

/** The result of a match as a chip: Win, Loss, Draw or Aborted. The History screen and the lobby share it. */
export const OutcomeChip = (props: { outcome: HistoryEntry["outcome"] }) => (
	<span class="history-outcome" data-outcome={props.outcome}>
		<OutcomeIcon outcome={props.outcome} />
		{OUTCOME_LABELS[props.outcome]()}
	</span>
)
