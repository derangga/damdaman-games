import { createEffect, Show } from "solid-js"
import { DrawControls } from "../match/DrawControls"
import type { MatchActions } from "../match/store"
import { m } from "../paraglide/messages.js"

export type Panel = "menu" | "resign" | null

/**
 * The match menu, and the confirm step of Resign. A modal dialog: Escape closes it, Tab stays inside, and focus goes
 * back to the button that opened it. Offer draw and Resign are online only.
 */
export const MatchMenu = (props: {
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
	let dialog: HTMLDialogElement | undefined
	createEffect(
		() => props.panel,
		(panel) => {
			const el = dialog
			if (!el) {
				return
			}
			if (panel === null) {
				if (el.open) {
					el.close()
				}
				return
			}
			if (!el.open) {
				el.showModal()
			}
			// The panel swaps its buttons, so the one that had focus is gone.
			el.querySelector<HTMLElement>("button:not(:disabled)")?.focus()
		},
	)

	return (
		<dialog
			ref={(node) => (dialog = node)}
			class="match-sheet"
			aria-labelledby="match-sheet-title"
			onClose={() => props.onPanel(null)}
		>
			<Show
				when={props.panel === "resign"}
				fallback={
					<>
						<h2 id="match-sheet-title">{m.match_menu()}</h2>
						<Show when={props.hint}>{(hint) => <p>{hint()}</p>}</Show>
						<Show when={props.online}>
							<DrawControls
								offered={props.offered}
								locked={props.locked}
								onOffer={() => {
									props.actions.offerDraw()
									props.onPanel(null)
								}}
								onResign={() => props.onPanel("resign")}
							/>
						</Show>
						<button type="button" class="ghost-btn" onClick={() => props.onLeave()}>
							{m.match_leave()}
						</button>
						<button type="button" class="ghost-btn" onClick={() => props.onPanel(null)}>
							{m.match_close()}
						</button>
					</>
				}
			>
				<h2 id="match-sheet-title">{m.match_resign_title()}</h2>
				<p>{m.match_resign_body({ opponent: props.opponent })}</p>
				<button type="button" class="ghost-btn" onClick={() => props.onPanel(null)}>
					{m.match_keep_playing()}
				</button>
				<button
					type="button"
					class="ghost-btn danger"
					onClick={() => {
						props.actions.resign()
						props.onPanel(null)
					}}
				>
					{m.match_resign()}
				</button>
			</Show>
		</dialog>
	)
}
