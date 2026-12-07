import type { HistoryEntry } from "@damdaman/protocol"
import "../app/history.css"
import { OUTCOME_LABELS } from "./format"

/** Icons from docs/design/screens/History.dc.html. A match that never finished has none. */
export const OutcomeIcon = ({ outcome }: { outcome: HistoryEntry["outcome"] }) => {
	const paths = {
		win: {
			width: 2.2,
			d: ["M8 4h8v5a4 4 0 0 1-8 0z", "M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8"],
		},
		loss: { width: 3, d: ["M6 6l12 12M18 6 6 18"] },
		draw: { width: 3, d: ["M6 10h12M6 14h12"] },
		aborted: null,
	}[outcome]
	if (paths === null) {
		return null
	}
	return (
		<svg
			width="18"
			height="18"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={paths.width}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{paths.d.map((d) => (
				<path key={d} d={d} />
			))}
		</svg>
	)
}

/** The result of a match as a chip: Win, Loss, Draw or Aborted. The History screen and the lobby share it. */
export const OutcomeChip = ({ outcome }: { outcome: HistoryEntry["outcome"] }) => (
	<span className="history-outcome" data-outcome={outcome}>
		<OutcomeIcon outcome={outcome} />
		{OUTCOME_LABELS[outcome]()}
	</span>
)
