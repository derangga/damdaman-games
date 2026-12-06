import { useAtomValue } from "@effect/atom-react"
import { Button } from "../ui/Button"
import { jumpCount } from "./path"
import { rejectionText } from "./rejection"
import { canPlayAtom, canUndoAtom, damLitAtom, inputBlockedAtom, localAtom } from "./store"
import type { MatchActions } from "./store"
import type { MatchView } from "./types"

/** Say what is going on, then the three buttons. Input is off while the board animates or a turn is pending. */
export const ActionBar = ({
	view,
	actions,
	picked,
	onDam,
	onCancelDam,
}: {
	view: MatchView
	actions: MatchActions
	/** How many stones are picked while calling DAM. Null when not calling. */
	picked: number | null
	onDam: () => void
	onCancelDam: () => void
}) => {
	const { path, rejection } = useAtomValue(localAtom)
	const canPlay = useAtomValue(canPlayAtom)
	const canUndo = useAtomValue(canUndoAtom)
	const damLit = useAtomValue(damLitAtom)
	const blocked = useAtomValue(inputBlockedAtom)
	const { game, seats } = view
	const picking = picked !== null
	const count = game.pendingDam?.count ?? 3
	const mover = seats[game.turn].name

	const status = rejection
		? { text: rejectionText(rejection), tone: "problem" }
		: picking
			? {
					text: `Tap ${count} of ${seats[game.pendingDam?.against ?? game.turn].name}'s stones (${picked} of ${count})`,
					tone: "dam",
				}
			: blocked
				? { text: "Moving…", tone: "quiet" }
				: damLit
					? {
							text: `${seats[game.pendingDam?.against ?? game.turn].name} missed a capture!`,
							tone: "dam",
						}
					: { text: `${mover} to move`, tone: "quiet" }

	return (
		<div className="actions">
			<p className="status" role="status" data-tone={status.tone}>
				<span className="status-dot" aria-hidden="true" />
				{status.text}
			</p>
			<div className="buttons">
				<Button.Undo
					aria-label="Undo last step"
					disabled={!canUndo || picking}
					onClick={actions.undo}
				/>
				{picking ? (
					<Button.Cancel onClick={onCancelDam} />
				) : (
					<Button.DAM
						badge={count}
						disabled={!damLit}
						aria-label={damLit ? `Call DAM: remove ${count} stones` : "DAM is not available"}
						onClick={onDam}
					/>
				)}
				<Button.Play
					badge={canPlay ? jumpCount(game, path) : 0}
					disabled={!canPlay || picking}
					onClick={actions.play}
				/>
			</div>
		</div>
	)
}
