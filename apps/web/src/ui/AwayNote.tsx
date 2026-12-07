import { useEffect, useState } from "react"
import { m } from "../paraglide/messages.js"
import "./card.css"

/** "Away", with the seconds left to come back when the deadline is known. Counts from the clock, so a throttled tab catches up. */
export const AwayNote = ({ deadline }: { deadline: number | null }) => {
	const [now, setNow] = useState(() => Date.now())
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000)
		return () => clearInterval(timer)
	}, [])
	return (
		<p className="card-away" role="status">
			{deadline === null
				? m.away_label()
				: m.away_countdown({ seconds: Math.max(0, Math.ceil((deadline - now) / 1000)) })}
		</p>
	)
}
