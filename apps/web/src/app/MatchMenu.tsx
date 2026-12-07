import { useEffect, useRef } from "react"
import { DrawControls } from "../match/DrawControls"
import type { MatchActions } from "../match/store"
import { m } from "../paraglide/messages.js"

export type Panel = "menu" | "resign" | null

/**
 * The match menu, and the confirm step of Resign. A modal dialog: Escape closes it, Tab stays inside, and focus goes
 * back to the button that opened it. Offer draw and Resign are online only.
 */
export const MatchMenu = ({
	panel,
	onPanel,
	online,
	offered,
	locked,
	hint,
	opponent,
	actions,
	onLeave,
}: {
	panel: Panel
	onPanel: (panel: Panel) => void
	online: boolean
	/** This player's own draw offer is waiting for an answer. */
	offered: boolean
	/** Any draw offer is waiting: Offer draw is off. */
	locked: boolean
	/** The rules line, online only. */
	hint: string | null
	opponent: string
	actions: Pick<MatchActions, "offerDraw" | "resign">
	onLeave: () => void
}) => {
	const dialog = useRef<HTMLDialogElement>(null)
	useEffect(() => {
		const el = dialog.current
		if (!el) {
			return
		}
		if (panel === null) {
			return el.open ? el.close() : undefined
		}
		if (!el.open) {
			el.showModal()
		}
		// The panel swaps its buttons, so the one that had focus is gone.
		el.querySelector<HTMLElement>("button:not(:disabled)")?.focus()
	}, [panel])

	return (
		<dialog
			ref={dialog}
			className="match-sheet"
			aria-labelledby="match-sheet-title"
			onClose={() => onPanel(null)}
		>
			{panel === "resign" ? (
				<>
					<h2 id="match-sheet-title">{m.match_resign_title()}</h2>
					<p>{m.match_resign_body({ opponent })}</p>
					<button type="button" className="ghost-btn" onClick={() => onPanel(null)}>
						{m.match_keep_playing()}
					</button>
					<button
						type="button"
						className="ghost-btn danger"
						onClick={() => {
							actions.resign()
							onPanel(null)
						}}
					>
						{m.match_resign()}
					</button>
				</>
			) : (
				<>
					<h2 id="match-sheet-title">{m.match_menu()}</h2>
					{hint && <p>{hint}</p>}
					{online && (
						<DrawControls
							offered={offered}
							locked={locked}
							onOffer={() => {
								actions.offerDraw()
								onPanel(null)
							}}
							onResign={() => onPanel("resign")}
						/>
					)}
					<button type="button" className="ghost-btn" onClick={onLeave}>
						{m.match_leave()}
					</button>
					<button type="button" className="ghost-btn" onClick={() => onPanel(null)}>
						{m.match_close()}
					</button>
				</>
			)}
		</dialog>
	)
}
