import { createSignal } from "solid-js"
import { m } from "../paraglide/messages.js"

export const DrawPrompt = (props: { name: string; onAnswer: (accept: boolean) => void }) => {
	const [sent, setSent] = createSignal(false)
	const answer = (accept: boolean) => {
		setSent(true)
		props.onAnswer(accept)
	}
	return (
		<div class="draw-prompt" role="alert">
			<p>{m.match_draw_offer_from({ name: props.name })}</p>
			<div class="draw-prompt-buttons">
				<button type="button" class="ghost-btn" disabled={sent()} onClick={() => answer(true)}>
					{m.common_accept()}
				</button>
				<button type="button" class="ghost-btn" disabled={sent()} onClick={() => answer(false)}>
					{m.common_decline()}
				</button>
			</div>
		</div>
	)
}
