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
} as const

export const drawReasons = {
	quiet_moves: m.result_draw_quiet_moves,
	repetition: m.result_draw_repetition,
	agreed: m.result_draw_agreed,
} as const

const Message = ({ result, view }: { result: MatchResult | Over; view: MatchView }) => {
	if (result.kind === "win") {
		return (
			<>
				<h2>{m.result_wins({ name: view.seats[result.winner].name })}</h2>
				<p>
					{reasons[result.reason]({ name: view.seats[result.winner === "A" ? "B" : "A"].name })}
				</p>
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
}: {
	outcome: MatchResult | Over
	view: MatchView
	onAgain: () => void
}) => (
	<div className="banner" role="status">
		<Message result={outcome} view={view} />
		<Button.Play label={m.result_play_again()} onClick={onAgain} />
	</div>
)
