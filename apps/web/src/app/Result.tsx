import type { Seat } from "@damdaman/engine"
import { createMemo, createSignal, For, onSettled, Show } from "solid-js"
import type { SoundName } from "../audio/sounds"
import { capturedBy } from "../match/captured"
import { drawReasons, reasons } from "../match/GameEndBanner"
import { canLeave, rematchStatus } from "../match/rematch"
import type { RematchStatus } from "../match/rematch"
import type { Over, Rematch } from "../match/store"
import type { Connection, MatchResult, MatchView } from "../match/types"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { TimerRing } from "../ui/TimerRing"
import { matchLine } from "./result-line"
import "./result.css"

/** The result shown by the headline: what the player reads first, then the reason in plain words. */
const headline = (result: MatchResult | Over, view: MatchView) => {
	const name = (seat: Seat) => view.seats[seat].name
	if (result.kind === "win") {
		const loser = result.winner === "A" ? "B" : "A"
		const reason = reasons[result.reason]({ name: name(loser) })
		return result.winner === view.you
			? { title: m.result_you_win(), cheer: m.result_cheer(), reason, won: true }
			: { title: m.result_wins({ name: name(result.winner) }), cheer: null, reason, won: false }
	}
	if (result.kind === "draw") {
		return {
			title: m.outcome_draw(),
			cheer: null,
			reason: drawReasons[result.reason](),
			won: false,
		}
	}
	return result.kind === "aborted"
		? {
				title: m.result_cancelled(),
				cheer: null,
				reason: m.result_never_joined(),
				won: false,
			}
		: { title: m.result_over(), cheer: null, reason: null, won: false }
}

/**
 * The jingle of the result. A match that never ran has none. `you` is null on one screen, where the winner is
 * whoever won.
 */
export const resultSound = (result: MatchResult | Over, you: Seat | null): SoundName | null => {
	if (result.kind === "win") {
		return you === null || result.winner === you ? "win" : "lose"
	}
	return result.kind === "draw" ? "draw" : null
}

/** Where each burst sits and what it is. How it flies out is `.burst-N` in result.css. */
const BURSTS = [
	{ at: [34, 58], kind: "stone" },
	{ at: [150, 52], kind: "spark" },
	{ at: [24, 128], kind: "spark" },
	{ at: [158, 122], kind: "stone" },
	{ at: [62, 22], kind: "spark" },
	{ at: [122, 18], kind: "dot" },
	{ at: [92, 156], kind: "dot" },
] as const
/** The player's stone, crowned, while stones and sparks burst out. The motion stops under reduced motion. */
const Celebration = () => (
	<svg width="180" height="170" viewBox="0 0 180 170" aria-hidden="true" class="celebration">
		<For each={BURSTS}>
			{(b, i) => (
				<g class={`burst burst-${i()}`}>
					<Show when={b.kind === "stone"}>
						<circle cx={b.at[0]} cy={b.at[1] + 2.2} r="11" fill="#B9C6DC" />
						<circle
							cx={b.at[0]}
							cy={b.at[1]}
							r="9.7"
							fill="#fff"
							stroke="#1D3E8A"
							stroke-width="2.6"
						/>
						<circle cx={b.at[0]} cy={b.at[1]} r="2.6" fill="#1D3E8A" />
					</Show>
					<Show when={b.kind === "spark"}>
						<path
							d={`M${b.at[0]} ${b.at[1] - 10} L${b.at[0] + 3} ${b.at[1] - 3} L${b.at[0] + 10} ${b.at[1]} L${b.at[0] + 3} ${b.at[1] + 3} L${b.at[0]} ${b.at[1] + 10} L${b.at[0] - 3} ${b.at[1] + 3} L${b.at[0] - 10} ${b.at[1]} L${b.at[0] - 3} ${b.at[1] - 3}z`}
							fill="#FFD60A"
						/>
					</Show>
					<Show when={b.kind === "dot"}>
						<circle cx={b.at[0]} cy={b.at[1]} r="6" fill="#FF5A36" />
					</Show>
				</g>
			)}
		</For>
		<g class="king">
			<circle cx="90" cy="108" r="40" fill="#B9C6DC" />
			<circle cx="90" cy="100" r="35.2" fill="#fff" stroke="#1D3E8A" stroke-width="9.6" />
			<circle cx="90" cy="100" r="9.6" fill="#1D3E8A" />
			<g class="crown">
				<path
					d="M62 62 L66 34 L78 50 L90 28 L102 50 L114 34 L118 62 Z"
					fill="#FFD60A"
					stroke="#B38F00"
					stroke-width="3"
					stroke-linejoin="round"
				/>
				<rect
					x="60"
					y="60"
					width="60"
					height="10"
					rx="4"
					fill="#FFD60A"
					stroke="#B38F00"
					stroke-width="3"
				/>
				<circle cx="90" cy="45" r="4" fill="#FF5A36" />
				<circle cx="72" cy="52" r="3" fill="#fff" />
				<circle cx="108" cy="52" r="3" fill="#fff" />
			</g>
		</g>
	</svg>
)

const StoneIcon = (props: { seat: Seat }) => (
	<svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true">
		<Show
			when={props.seat === "A"}
			fallback={
				<>
					<circle cx="10" cy="11.5" r="8" fill="#B9C6DC" />
					<circle cx="10" cy="10" r="7" fill="#fff" stroke="#1D3E8A" stroke-width="2.2" />
					<circle cx="10" cy="10" r="2" fill="#1D3E8A" />
				</>
			}
		>
			<circle cx="10" cy="11.5" r="8" fill="#9E2414" />
			<circle cx="10" cy="10" r="8" fill="#E8432C" />
			<ellipse cx="8" cy="7" rx="3.5" ry="2" fill="#fff" opacity=".45" />
		</Show>
	</svg>
)

/** One row of the table: a label and the two players' numbers, the player's own first. */
const Stat = (props: { label: string; you: number; opponent: number }) => (
	<div class="result-row" role="row">
		<span role="rowheader">{props.label}</span>
		<span role="cell">{props.you}</span>
		<span role="cell">{props.opponent}</span>
	</div>
)

const ZONE_TEXT = {
	pending: m.result_zone_pending,
	starting: m.result_zone_starting,
	closed: m.result_zone_closed,
} as const

const zoneText = (status: RematchStatus, opponent: string) => {
	switch (status.kind) {
		case "open":
			return status.opponentReady ? m.result_zone_they_want({ opponent }) : m.result_zone_open()
		case "waiting":
			return m.result_zone_waiting({ opponent })
		default:
			return ZONE_TEXT[status.kind]()
	}
}

/** The rematch zone is live: a countdown from the Room's deadline. A new reading every 250 ms keeps the second honest. */
const useClockNow = () => {
	const [now, setNow] = createSignal(Date.now())
	onSettled(() => {
		const timer = setInterval(() => setNow(Date.now()), 250)
		return () => clearInterval(timer)
	})
	return now
}

/**
 * The result screen of an online match: the headline (a crowned stone when the player won), the numbers, and a
 * 15 s rematch countdown with Rematch and Back to lobby. Rematch is off unless the player may still press it and the
 * socket is live: after a press, once the window is over, and while the connection is down.
 */
export const Result = (props: {
	view: MatchView
	result: MatchResult | Over
	rematch: Rematch
	connection: Connection
	onRematch: () => void
	onLeave: () => void
}) => {
	const now = useClockNow()
	const status = createMemo(() =>
		rematchStatus(props.rematch, props.view.you, props.view.status, now()),
	)
	const you = () => props.view.you
	const opponent = () => (you() === "A" ? "B" : "A")
	const head = createMemo(() => headline(props.result, props.view))
	const canPress = () => status().kind === "open" && props.connection.kind === "live"
	const ring = () => {
		const current = status()
		return current.kind === "open" || current.kind === "waiting" ? current.ring : null
	}
	return (
		<main class="result" data-won={head().won ? "true" : "false"}>
			<header class="result-head">
				<Show when={head().won}>
					<Celebration />
				</Show>
				<h1>{head().title}</h1>
				<Show when={head().cheer}>{(cheer) => <p class="result-cheer">{cheer()}</p>}</Show>
				<Show when={head().reason}>{(reason) => <p class="result-reason">{reason()}</p>}</Show>
			</header>
			<div class="result-body">
				<section class="result-card" role="table" aria-label={m.result_table_label()}>
					<div class="result-row result-names" role="row">
						<span aria-hidden="true" />
						<span role="columnheader">
							<StoneIcon seat={you()} />
							{m.common_you()}
						</span>
						<span role="columnheader">
							<StoneIcon seat={opponent()} />
							{props.view.seats[opponent()].name}
						</span>
					</div>
					<Stat
						label={m.result_stat_captured()}
						you={capturedBy(props.view.game, you())}
						opponent={capturedBy(props.view.game, opponent())}
					/>
					<Stat
						label={m.result_stat_kings()}
						you={props.view.stats.kings[you()]}
						opponent={props.view.stats.kings[opponent()]}
					/>
					<Stat
						label={m.result_stat_dams()}
						you={props.view.stats.dams[you()]}
						opponent={props.view.stats.dams[opponent()]}
					/>
				</section>
				<p class="result-line">{matchLine(props.view)}</p>
				<div class="result-actions">
					<p class="result-zone" role="status">
						<Show when={ring()}>{(current) => <TimerRing {...current()} />}</Show>
						{zoneText(status(), props.view.seats[opponent()].name)}
					</p>
					{/* Rematch comes first in the DOM, so a phone stacks it on top. A desktop row reverses it. */}
					<div class="result-buttons">
						<Button.Rematch disabled={!canPress()} onClick={() => props.onRematch()}>
							{m.result_rematch()}
						</Button.Rematch>
						{/* Once both seats are ready the Room ignores a leave, so a player who left would only be moved without the screen. */}
						<Button.Paper disabled={!canLeave(status())} onClick={() => props.onLeave()}>
							{m.result_back()}
						</Button.Paper>
					</div>
				</div>
			</div>
		</main>
	)
}
