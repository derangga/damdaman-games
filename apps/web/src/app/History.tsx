import type { HistoryEntry, HistoryFilter, HistoryTotals as Totals } from "@damdaman/protocol"
import { createSignal, For, Show, Switch, Match } from "solid-js"
import {
	detailLabel,
	emptyTitle,
	FILTERS,
	opponentLabel,
	opponentName,
	rulesLabel,
	whenLabel,
} from "../history/format"
import type { HistoryData } from "../history/feed"
import { OutcomeChip, OutcomeIcon } from "../history/OutcomeChip"
import { phaseOf } from "../history/phase"
import { useHistory } from "../history/use-history"
import { AsyncData, dataOf } from "../net/async-data"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { Avatar } from "./Avatar"
import { useNavigate } from "./router"
import "./history.css"

/** Wins, losses and draws over all matches. It shows once the first answer is in, and a filter does not change it. */
export const HistoryTotals = (props: { totals: Totals }) => (
	<section class="history-totals" aria-label={m.history_totals_label()}>
		<For
			each={
				[
					["win", m.history_wins],
					["loss", m.history_losses],
					["draw", m.history_draws],
				] as const
			}
		>
			{([outcome, label]) => (
				<div class="history-total" data-outcome={outcome}>
					<OutcomeIcon outcome={outcome} />
					<span class="history-total-count">{props.totals[outcome]}</span>
					<span class="history-total-label">{label()}</span>
				</div>
			)}
		</For>
	</section>
)

/** Real buttons in a group: `aria-pressed` says which one is on, and Tab and Enter work without extra code. */
const HistoryFilters = (props: {
	filter: HistoryFilter | null
	onFilter: (filter: HistoryFilter | null) => void
}) => (
	<div class="history-filters" role="group" aria-label={m.history_filter_label()}>
		<For each={FILTERS}>
			{(f) => (
				<button
					type="button"
					class="history-pill"
					aria-pressed={f.filter === props.filter ? "true" : "false"}
					onClick={() => props.onFilter(f.filter)}
				>
					<Show when={f.filter === props.filter}>
						<svg
							width="18"
							height="18"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="3"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M5 12.5 10 17.5 19 7" />
						</svg>
					</Show>
					{f.label()}
				</button>
			)}
		</For>
	</div>
)

/** The phone rows. Keyed by room, so a refresh with the same matches keeps every row as it is. */
const HistoryList = (props: {
	entries: ReadonlyArray<HistoryEntry>
	now: number
	busy: boolean
}) => (
	<ul
		class="history-list"
		aria-label={m.history_list_label()}
		aria-busy={props.busy ? "true" : "false"}
	>
		<For each={props.entries} keyed={(entry) => entry.roomId}>
			{(entry) => (
				<li class="history-row">
					<OutcomeChip outcome={entry().outcome} />
					<div class="history-text">
						<div class="history-opponent">{opponentLabel(entry())}</div>
						<div class="history-detail">{detailLabel(entry(), props.now)}</div>
					</div>
				</li>
			)}
		</For>
	</ul>
)

/** The desktop table. CSS shows one of the list and the table, and `display: none` keeps the other out of the accessibility tree. */
const HistoryTable = (props: {
	entries: ReadonlyArray<HistoryEntry>
	now: number
	busy: boolean
}) => (
	<div class="history-panel">
		<table
			class="history-table"
			aria-label={m.history_list_label()}
			aria-busy={props.busy ? "true" : "false"}
		>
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
				<For each={props.entries} keyed={(entry) => entry.roomId}>
					{(entry) => (
						<tr>
							<td>
								<OutcomeChip outcome={entry().outcome} />
							</td>
							<td>
								<span class="history-who">
									<Avatar name={opponentName(entry())} seat="B" />
									{opponentName(entry())}
								</span>
							</td>
							<td>{rulesLabel(entry())}</td>
							<td>{entry().turns}</td>
							<td>{whenLabel(entry().endedAt, props.now)}</td>
						</tr>
					)}
				</For>
			</tbody>
		</table>
	</div>
)

/**
 * The list for one filter. While a fresh first page loads, or after that load failed, the last list stays on screen,
 * so the screen says "Loading" only on the first visit.
 */
export const HistoryView = (props: {
	list: AsyncData<HistoryData, "unavailable">
	filter: HistoryFilter | null
	hasMore: boolean
	canLoadMore: boolean
	moreStatus: "idle" | "loading" | "failed"
	now: number
	onMore: () => void
	onRetry: () => void
	onPlay: () => void
}) => {
	const phase = () => phaseOf(props.list)
	const entries = () => dataOf(props.list)?.entries ?? []
	const refreshing = () => AsyncData.$is("Refreshing")(props.list)
	return (
		<>
			<Show when={AsyncData.$is("Stale")(props.list)}>
				<section class="history-note" role="alert">
					<p>{m.history_stale()}</p>
					<Button.Slate onClick={() => props.onRetry()}>{m.history_retry()}</Button.Slate>
				</section>
			</Show>
			<Switch>
				<Match when={phase() === "failed"}>
					<section class="history-note" role="alert">
						<p>{m.history_failed()}</p>
						<Button.Slate onClick={() => props.onRetry()}>{m.history_retry()}</Button.Slate>
					</section>
				</Match>
				<Match when={phase() === "loading"}>
					<p class="history-note" role="status">
						{m.history_loading()}
					</p>
				</Match>
				<Match when={phase() === "empty"}>
					<section class="history-note history-empty">
						<div class="history-empty-title">{emptyTitle(props.filter)}</div>
						<Show when={props.filter === null}>
							<p>{m.history_empty_hint()}</p>
							<Button.Slate onClick={() => props.onPlay()}>{m.history_play()}</Button.Slate>
						</Show>
					</section>
				</Match>
				<Match when={phase() === "list"}>
					<HistoryList entries={entries()} now={props.now} busy={refreshing()} />
					<HistoryTable entries={entries()} now={props.now} busy={refreshing()} />
					<Show when={props.moreStatus === "failed"}>
						<p class="history-note" role="alert">
							{m.history_more_failed()}
						</p>
					</Show>
					<Show when={props.hasMore}>
						<Button.Slate disabled={!props.canLoadMore} onClick={() => props.onMore()}>
							{props.moreStatus === "loading" ? m.history_busy() : m.history_more()}
						</Button.Slate>
					</Show>
				</Match>
			</Switch>
		</>
	)
}

export const History = () => {
	const navigate = useNavigate()
	const history = useHistory()
	// Fixed at mount: "Today" and "Yesterday" do not need to tick while the list is open.
	const [now] = createSignal(Date.now())
	return (
		<div class="history">
			<div class="history-head">
				<h1>{m.nav_history()}</h1>
				<Show when={history.totals()}>{(totals) => <HistoryTotals totals={totals()} />}</Show>
			</div>
			<HistoryFilters filter={history.filter()} onFilter={history.setFilter} />
			<HistoryView
				list={history.list()}
				filter={history.filter()}
				hasMore={history.hasMore()}
				canLoadMore={history.canLoadMore()}
				moreStatus={history.moreStatus()}
				now={now()}
				onMore={history.loadMore}
				onRetry={history.retry}
				onPlay={() => navigate("setup")}
			/>
		</div>
	)
}
