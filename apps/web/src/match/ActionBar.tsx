import { useAtomValue } from "@effect/atom-react"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { jumpCount } from "./path"
import { rejectionText } from "./rejection"
import { canPlayAtom, canUndoAtom, damLitAtom, inputBlockedAtom, localAtom } from "./store"
import type { MatchActions } from "./store"
import type { MatchView, Rejection } from "./types"

/** The status line. A rejection wins, then picking for DAM, a move in flight, a missed capture, and whose turn it is. */
const statusOf = (s: {
	rejection: Rejection | null
	picked: number | null
	blocked: boolean
	damLit: boolean
	count: number
	against: string
	mover: string
}) => {
	if (s.rejection) {
		return { text: rejectionText(s.rejection), tone: "problem" }
	}
	if (s.picked !== null) {
		return {
			text: m.match_status_pick({ count: s.count, against: s.against, picked: s.picked }),
			tone: "dam",
		}
	}
	if (s.blocked) {
		return { text: m.match_status_moving(), tone: "quiet" }
	}
	if (s.damLit) {
		return { text: m.match_status_missed({ against: s.against }), tone: "dam" }
	}
	return { text: m.match_status_turn({ mover: s.mover }), tone: "quiet" }
}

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
	const status = statusOf({
		rejection,
		picked,
		blocked,
		damLit,
		count,
		against: seats[game.pendingDam?.against ?? game.turn].name,
		mover: seats[game.turn].name,
	})

	return (
		<div className="actions">
			<p className="status" role="status" data-tone={status.tone}>
				<span className="status-dot" aria-hidden="true" />
				{status.text}
			</p>
			<div className="buttons">
				<Button.Undo
					aria-label={m.match_undo()}
					disabled={!canUndo || picking}
					onClick={actions.undo}
				/>
				{picking ? (
					<Button.Cancel onClick={onCancelDam} />
				) : (
					<Button.DAM
						badge={count}
						disabled={!damLit}
						aria-label={
							damLit
								? m.match_dam_call({ stones: m.stones_count({ count }) })
								: m.match_dam_unavailable()
						}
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
