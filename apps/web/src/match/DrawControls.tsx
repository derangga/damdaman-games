import { m } from "../paraglide/messages.js"

/**
 * Offer draw and Resign, as the match menu and the desktop foot both show them. `offered` is this player's own offer,
 * and `locked` is any offer: the Room ignores a second one while one waits.
 */
export const DrawControls = (props: {
	offered: boolean
	locked: boolean
	onOffer: () => void
	onResign: () => void
}) => (
	<>
		<button type="button" class="ghost-btn" disabled={props.locked} onClick={() => props.onOffer()}>
			{props.offered ? m.match_draw_offered() : m.match_offer_draw()}
		</button>
		<button type="button" class="ghost-btn" onClick={() => props.onResign()}>
			{m.match_resign()}
		</button>
	</>
)
