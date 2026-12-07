import { useState } from "react"
import { m } from "../paraglide/messages.js"

/** The other seat offered a draw. Both buttons stop once one is pressed: the Room answers with the next view. */
export const DrawPrompt = ({
	name,
	onAnswer,
}: {
	name: string
	onAnswer: (accept: boolean) => void
}) => {
	const [sent, setSent] = useState(false)
	const answer = (accept: boolean) => {
		setSent(true)
		onAnswer(accept)
	}
	return (
		<div className="draw-prompt" role="alert">
			<p>{m.match_draw_offer_from({ name })}</p>
			<div className="draw-prompt-buttons">
				<button type="button" className="ghost-btn" disabled={sent} onClick={() => answer(true)}>
					{m.common_accept()}
				</button>
				<button type="button" className="ghost-btn" disabled={sent} onClick={() => answer(false)}>
					{m.common_decline()}
				</button>
			</div>
		</div>
	)
}
