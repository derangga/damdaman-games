import type { Seat } from "@damdaman/engine"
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

const Message = ({
	result,
	view,
	you,
}: {
	result: MatchResult | Over
	view: MatchView
	you?: Seat
}) => {
	if (result.kind === "win") {
		const loser = view.seats[result.winner === "A" ? "B" : "A"]
		// Against the computer: the computer's win has no reason line, since the reasons are written about the loser by name ("You has no stones left").
		if (you !== undefined && result.winner !== you) {
			return <h2>{m.result_wins({ name: view.seats[result.winner].name })}</h2>
		}
		return (
			<>
				<h2>
					{you === undefined
						? m.result_wins({ name: view.seats[result.winner].name })
						: m.result_you_win()}
				</h2>
				<p>{reasons[result.reason]({ name: loser.name })}</p>
			</>
		)
	}
	if (result.kind === "draw") {
		return (
			<>
				<h2>{m.outcome_draw()}</h2>
				<p>{drawReasons[result.reason]()}</p>
			</>
		)
	}
	return result.kind === "aborted" ? (
		<>
			<h2>{m.result_cancelled()}</h2>
			<p>{m.result_never_joined()}</p>
		</>
	) : (
		<h2>{m.result_over()}</h2>
	)
}

/** Minimal: the full Result screen is a later issue. The result is the engine's verdict or the Room's `room:ended`. */
export const GameEndBanner = ({
	outcome,
	view,
	onAgain,
	you,
}: {
	outcome: MatchResult | Over
	view: MatchView
	onAgain: () => void
	/** The player's own seat against the computer. Unset on one screen, where the winner is whoever won. */
	you?: Seat
}) => (
	<div className="banner" role="status">
		<Message result={outcome} view={view} you={you} />
		<Button.Play label={m.result_play_again()} onClick={onAgain} />
	</div>
)
