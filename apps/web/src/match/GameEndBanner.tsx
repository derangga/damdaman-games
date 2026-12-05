import type { Outcome } from "@damdaman/engine"
import { Button } from "../ui/Button"
import type { MatchView } from "./types"

const reasons = {
	no_stones: "has no stones left",
	no_moves: "cannot move",
	quiet_moves: "No capture for too long.",
	repetition: "The same position came up three times.",
} as const

/** Minimal: the full Result screen is a later issue. */
export const GameEndBanner = ({
	outcome,
	view,
	onAgain,
}: {
	outcome: Exclude<Outcome, { kind: "ongoing" }>
	view: MatchView
	onAgain: () => void
}) => (
	<div className="banner" role="status">
		{outcome.kind === "win" ? (
			<>
				<h2>{view.seats[outcome.winner].name} wins</h2>
				<p>
					{view.seats[outcome.winner === "A" ? "B" : "A"].name} {reasons[outcome.reason]}.
				</p>
			</>
		) : (
			<>
				<h2>Draw</h2>
				<p>{reasons[outcome.reason]}</p>
			</>
		)}
		<Button.Play label="Play again" onClick={onAgain} />
	</div>
)
