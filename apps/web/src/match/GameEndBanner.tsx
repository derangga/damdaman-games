import type { Seat } from "@damdaman/engine"
import { Match, Show, Switch } from "solid-js"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import type { Over } from "./store"
import type { MatchResult, MatchView } from "./types"

/** Why a player lost, as a sentence about the loser: `reasons.resign({ name })` is "Sekar resigned." */
export const reasons = {
	no_stones: m.result_reason_no_stones,
	no_moves: m.result_reason_no_moves,
	timeout: m.result_reason_timeout,
	disconnect: m.result_reason_disconnect,
	resign: m.result_reason_resign,
	abandoned: m.result_reason_abandoned,
} as const

export const drawReasons = {
	quiet_moves: m.result_draw_quiet_moves,
	repetition: m.result_draw_repetition,
	agreed: m.result_draw_agreed,
} as const

/** Against the computer: the computer's win has no reason line, since the reasons are written about the loser by name ("You has no stones left"). */
const Win = (props: {
	result: Extract<MatchResult, { kind: "win" }>
	view: MatchView
	you?: Seat
}) => (
	<Show
		when={props.you === undefined || props.result.winner === props.you}
		fallback={<h2>{m.result_wins({ name: props.view.seats[props.result.winner].name })}</h2>}
	>
		<h2>
			{props.you === undefined
				? m.result_wins({ name: props.view.seats[props.result.winner].name })
				: m.result_you_win()}
		</h2>
		<p>
			{reasons[props.result.reason]({
				name: props.view.seats[props.result.winner === "A" ? "B" : "A"].name,
			})}
		</p>
	</Show>
)

const Message = (props: { result: MatchResult | Over; view: MatchView; you?: Seat }) => (
	<Switch fallback={<h2>{m.result_over()}</h2>}>
		<Match when={props.result.kind === "win" && props.result}>
			{(result) => <Win result={result()} view={props.view} you={props.you} />}
		</Match>
		<Match when={props.result.kind === "draw" && props.result}>
			{(result) => (
				<>
					<h2>{m.outcome_draw()}</h2>
					<p>{drawReasons[result().reason]()}</p>
				</>
			)}
		</Match>
		<Match when={props.result.kind === "aborted"}>
			<h2>{m.result_cancelled()}</h2>
			<p>{m.result_never_joined()}</p>
		</Match>
	</Switch>
)

/** Minimal: the full Result screen is a later issue. The result is the engine's verdict or the Room's `room:ended`. */
export const GameEndBanner = (props: {
	outcome: MatchResult | Over
	view: MatchView
	onAgain: () => void
	/** The player's own seat against the computer. Unset on one screen, where the winner is whoever won. */
	you?: Seat
}) => (
	<div class="banner" role="status">
		<div class="banner-text">
			<Message result={props.outcome} view={props.view} you={props.you} />
		</div>
		<Button.Play label={m.result_play_again()} onClick={() => props.onAgain()} />
	</div>
)
