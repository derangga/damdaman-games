import { Button } from "../ui/Button"
import type { Over } from "./store"
import type { MatchResult, MatchView } from "./types"

export const reasons = {
	no_stones: "has no stones left",
	no_moves: "cannot move",
	timeout: "ran out of time",
	disconnect: "did not come back",
	resign: "resigned",
} as const

export const drawReasons = {
	quiet_moves: "No capture for too long.",
	repetition: "The same position came up three times.",
	agreed: "Both players agreed to a draw.",
} as const

const Message = ({ result, view }: { result: MatchResult | Over; view: MatchView }) => {
	if (result.kind === "win") {
		return (
			<>
				<h2>{view.seats[result.winner].name} wins</h2>
				<p>
					{view.seats[result.winner === "A" ? "B" : "A"].name} {reasons[result.reason]}.
				</p>
			</>
		)
	}
	if (result.kind === "draw") {
		return (
			<>
				<h2>Draw</h2>
				<p>{drawReasons[result.reason]}</p>
			</>
		)
	}
	return result.kind === "aborted" ? (
		<>
			<h2>Match cancelled</h2>
			<p>A player never joined.</p>
		</>
	) : (
		<h2>The match is over</h2>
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
		<Button.Play label="Play again" onClick={onAgain} />
	</div>
)
