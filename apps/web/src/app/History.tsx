import type { HistoryEntry, HistoryFilter, HistoryTotals as Totals } from "@damdaman/protocol"
import { useState } from "react"
import {
	detailLabel,
	emptyTitle,
	FILTERS,
	opponentLabel,
	opponentName,
	rulesLabel,
	whenLabel,
} from "../history/format"
import { OutcomeChip, OutcomeIcon } from "../history/OutcomeChip"
import { phaseOf } from "../history/phase"
import { useHistory } from "../history/use-history"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { Avatar } from "./Avatar"
import { useNavigate } from "./router"
import "./history.css"

/** Wins, losses and draws over all matches. It shows once the first answer is in, and a filter does not change it. */
export const HistoryTotals = ({ totals }: { totals: Totals }) => (
	<section className="history-totals" aria-label={m.history_totals_label()}>
		{(
			[
				["win", m.history_wins],
				["loss", m.history_losses],
				["draw", m.history_draws],
			] as const
		).map(([outcome, label]) => (
			<div key={outcome} className="history-total" data-outcome={outcome}>
				<OutcomeIcon outcome={outcome} />
				<span className="history-total-count">{totals[outcome]}</span>
				<span className="history-total-label">{label()}</span>
			</div>
		))}
	</section>
)

/** Real buttons in a group: `aria-pressed` says which one is on, and Tab and Enter work without extra code. */
const HistoryFilters = ({
	filter,
	onFilter,
}: {
	filter: HistoryFilter | null
	onFilter: (filter: HistoryFilter | null) => void
}) => (
	<div className="history-filters" role="group" aria-label={m.history_filter_label()}>
		{FILTERS.map((f) => (
			<button
				key={f.filter ?? "all"}
				type="button"
				className="history-pill"
				aria-pressed={f.filter === filter}
				onClick={() => onFilter(f.filter)}
			>
				{f.filter === filter && (
					<svg
						width="18"
						height="18"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth="3"
						strokeLinecap="round"
						strokeLinejoin="round"
						aria-hidden="true"
					>
						<path d="M5 12.5 10 17.5 19 7" />
					</svg>
				)}
				{f.label()}
			</button>
		))}
	</div>
)

/** The phone rows. */
const HistoryList = ({ entries, now }: { entries: ReadonlyArray<HistoryEntry>; now: number }) => (
	<ul className="history-list" aria-label={m.history_list_label()}>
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
		<table className="history-table" aria-label={m.history_list_label()}>
			<thead>
				<tr>
					<th scope="col">{m.history_col_result()}</th>
					<th scope="col">{m.history_col_opponent()}</th>
					<th scope="col">{m.history_col_rules()}</th>
					<th scope="col">{m.history_col_moves()}</th>
					<th scope="col">{m.history_col_played()}</th>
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
export const HistoryView = ({
	entries,
	filter,
	hasMore,
	busy,
	failed,
	now,
	onMore,
	onPlay,
}: {
	entries: ReadonlyArray<HistoryEntry> | null
	filter: HistoryFilter | null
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
				<p>{m.history_failed()}</p>
				<Button.Slate disabled={busy} onClick={onMore}>
					{m.history_retry()}
				</Button.Slate>
			</section>
		)
	}
	if (phase === "loading") {
		return (
			<p className="history-note" role="status">
				{m.history_loading()}
			</p>
		)
	}
	if (phase === "empty") {
		return (
			<section className="history-note history-empty">
				<div className="history-empty-title">{emptyTitle(filter)}</div>
				{filter === null && (
					<>
						<p>{m.history_empty_hint()}</p>
						<Button.Slate onClick={onPlay}>{m.history_play()}</Button.Slate>
					</>
				)}
			</section>
		)
	}
	return (
		<>
			<HistoryList entries={entries ?? []} now={now} />
			<HistoryTable entries={entries ?? []} now={now} />
			{failed && (
				<p className="history-note" role="alert">
					{m.history_more_failed()}
				</p>
			)}
			{hasMore && (
				<Button.Slate disabled={busy} onClick={onMore}>
					{busy ? m.history_busy() : m.history_more()}
				</Button.Slate>
			)}
		</>
	)
}

export const History = () => {
	const navigate = useNavigate()
	const { entries, totals, filter, hasMore, busy, failed, more, setFilter } = useHistory()
	// Fixed at mount: "Today" and "Yesterday" do not need to tick while the list is open.
	const [now] = useState(() => Date.now())
	return (
		<div className="history">
			<div className="history-head">
				<h1>{m.nav_history()}</h1>
				{totals !== null && <HistoryTotals totals={totals} />}
			</div>
			<HistoryFilters filter={filter} onFilter={setFilter} />
			<HistoryView
				entries={entries}
				filter={filter}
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
