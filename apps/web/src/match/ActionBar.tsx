import { useAtomValue } from "@effect/atom-solid"
import { createMemo, Show } from "solid-js"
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
export const ActionBar = (props: {
	view: MatchView
	actions: MatchActions
	/** How many stones are picked while calling DAM. Null when not calling. */
	picked: number | null
	onDam: () => void
	onCancelDam: () => void
}) => {
	const local = useAtomValue(() => localAtom)
	const canPlay = useAtomValue(() => canPlayAtom)
	const canUndo = useAtomValue(() => canUndoAtom)
	const damLit = useAtomValue(() => damLitAtom)
	const blocked = useAtomValue(() => inputBlockedAtom)
	const picking = () => props.picked !== null
	const count = () => props.view.game.pendingDam?.count ?? 3
	const status = createMemo(() =>
		statusOf({
			rejection: local().rejection,
			picked: props.picked,
			blocked: blocked(),
			damLit: damLit(),
			count: count(),
			against: props.view.seats[props.view.game.pendingDam?.against ?? props.view.game.turn].name,
			mover: props.view.seats[props.view.game.turn].name,
		}),
	)

	return (
		<div class="actions">
			<p class="status" role="status" data-tone={status().tone}>
				<span class="status-dot" aria-hidden="true" />
				{status().text}
			</p>
			<div class="buttons">
				<Button.Undo
					aria-label={m.match_undo()}
					disabled={!canUndo() || picking()}
					onClick={() => props.actions.undo()}
				/>
				<Show
					when={picking()}
					fallback={
						<Button.DAM
							badge={count()}
							disabled={!damLit()}
							aria-label={
								damLit()
									? m.match_dam_call({ stones: m.stones_count({ count: count() }) })
									: m.match_dam_unavailable()
							}
							onClick={() => props.onDam()}
						/>
					}
				>
					<Button.Cancel onClick={() => props.onCancelDam()} />
				</Show>
				<Button.Play
					badge={canPlay() ? jumpCount(props.view.game, local().path) : 0}
					disabled={!canPlay() || picking()}
					onClick={() => props.actions.play()}
				/>
			</div>
		</div>
	)
}
