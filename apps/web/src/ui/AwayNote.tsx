import { createSignal, onSettled } from "solid-js"
import { m } from "../paraglide/messages.js"
import "./card.css"

/** "Away", with the seconds left to come back when the deadline is known. Counts from the clock, so a throttled tab catches up. */
export const AwayNote = (props: { deadline: number | null }) => {
	const [now, setNow] = createSignal(Date.now())
	onSettled(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000)
		return () => clearInterval(timer)
	})
	const text = () => {
		const deadline = props.deadline
		return deadline === null
			? m.away_label()
			: m.away_countdown({ seconds: Math.max(0, Math.ceil((deadline - now()) / 1000)) })
	}
	return (
		<p class="card-away" role="status">
			{text()}
		</p>
	)
}
