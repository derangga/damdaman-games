import type { HistoryEntry } from "@damdaman/protocol"
import { useState } from "react"
import { OUTCOME_LABELS, detailLabel, opponentLabel } from "../history/format"
import { phaseOf } from "../history/phase"
import { useHistory } from "../history/use-history"
import { Button } from "../ui/Button"
import { useNavigate } from "./router"
import "./history.css"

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
			<ul className="history-list" aria-label="Your finished matches">
				{(entries ?? []).map((entry) => (
					<li key={entry.roomId} className="history-row">
						<span className="history-outcome" data-outcome={entry.outcome}>
							{OUTCOME_LABELS[entry.outcome]}
						</span>
						<div className="history-text">
							<div className="history-opponent">{opponentLabel(entry)}</div>
							<div className="history-detail">{detailLabel(entry, now)}</div>
						</div>
					</li>
				))}
			</ul>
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
