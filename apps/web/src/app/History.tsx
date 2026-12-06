import type { HistoryEntry } from "@damdaman/protocol"
import { useState } from "react"
import {
	OUTCOME_LABELS,
	detailLabel,
	opponentLabel,
	opponentName,
	rulesLabel,
	whenLabel,
} from "../history/format"
import { phaseOf } from "../history/phase"
import { useHistory } from "../history/use-history"
import { Button } from "../ui/Button"
import { Avatar } from "./Avatar"
import { useNavigate } from "./router"
import "./history.css"

/** Icons from docs/design/screens/History.dc.html. A match that never finished has none. */
const OutcomeIcon = ({ outcome }: { outcome: HistoryEntry["outcome"] }) => {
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

const OutcomeChip = ({ outcome }: { outcome: HistoryEntry["outcome"] }) => (
	<span className="history-outcome" data-outcome={outcome}>
		<OutcomeIcon outcome={outcome} />
		{OUTCOME_LABELS[outcome]}
	</span>
)

/** The phone rows. */
const HistoryList = ({ entries, now }: { entries: ReadonlyArray<HistoryEntry>; now: number }) => (
	<ul className="history-list" aria-label="Your finished matches">
		{entries.map((entry) => (
			<li key={entry.roomId} className="history-row">
				<OutcomeChip outcome={entry.outcome} />
				<div className="history-text">
					<div className="history-opponent">{opponentLabel(entry)}</div>
					<div className="history-detail">{detailLabel(entry, now)}</div>
				</div>
			</li>
		))}
	</ul>
)

/** The desktop table. CSS shows one of the list and the table, and `display: none` keeps the other out of the accessibility tree. */
const HistoryTable = ({ entries, now }: { entries: ReadonlyArray<HistoryEntry>; now: number }) => (
	<div className="history-panel">
		<table className="history-table" aria-label="Your finished matches">
			<thead>
				<tr>
					<th scope="col">Result</th>
					<th scope="col">Opponent</th>
					<th scope="col">Rules</th>
					<th scope="col">Moves</th>
					<th scope="col">Played</th>
				</tr>
			</thead>
			<tbody>
				{entries.map((entry) => (
					<tr key={entry.roomId}>
						<td>
							<OutcomeChip outcome={entry.outcome} />
						</td>
						<td>
							<span className="history-who">
								<Avatar name={opponentName(entry)} seat="B" />
								{opponentName(entry)}
							</span>
						</td>
						<td>{rulesLabel(entry)}</td>
						<td>{entry.turns}</td>
						<td>{whenLabel(entry.endedAt, now)}</td>
					</tr>
				))}
			</tbody>
		</table>
	</div>
)

/** `entries` is null until the first page arrives. */
const HistoryView = ({
	entries,
	hasMore,
	busy,
	failed,
	now,
	onMore,
	onPlay,
}: {
	entries: ReadonlyArray<HistoryEntry> | null
	hasMore: boolean
	busy: boolean
	failed: boolean
	now: number
	onMore: () => void
	onPlay: () => void
}) => {
	const phase = phaseOf(entries, failed)
	if (phase === "failed") {
		return (
			<section className="history-note" role="alert">
				<p>We could not load your history. Check your connection, then try again.</p>
				<Button.Slate disabled={busy} onClick={onMore}>
					Try again
				</Button.Slate>
			</section>
		)
	}
	if (phase === "loading") {
		return (
			<p className="history-note" role="status">
				Loading your matches...
			</p>
		)
	}
	if (phase === "empty") {
		return (
			<section className="history-note history-empty">
				<div className="history-empty-title">No matches yet</div>
				<p>Your finished matches show up here, newest first.</p>
				<Button.Slate onClick={onPlay}>Play a match</Button.Slate>
			</section>
		)
	}
	return (
		<>
			<HistoryList entries={entries ?? []} now={now} />
			<HistoryTable entries={entries ?? []} now={now} />
			{failed && (
				<p className="history-note" role="alert">
					We could not load more matches. Check your connection, then try again.
				</p>
			)}
			{hasMore && (
				<Button.Slate disabled={busy} onClick={onMore}>
					{busy ? "Loading..." : "Load more"}
				</Button.Slate>
			)}
		</>
	)
}

export const History = () => {
	const navigate = useNavigate()
	const { entries, hasMore, busy, failed, more } = useHistory()
	// Fixed at mount: "Today" and "Yesterday" do not need to tick while the list is open.
	const [now] = useState(() => Date.now())
	return (
		<div className="history">
			<h1>History</h1>
			<HistoryView
				entries={entries}
				hasMore={hasMore}
				busy={busy}
				failed={failed}
				now={now}
				onMore={more}
				onPlay={() => navigate("setup")}
			/>
		</div>
	)
}
