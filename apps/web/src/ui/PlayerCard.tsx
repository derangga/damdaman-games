import type { ReactNode } from "react"
import { m } from "../paraglide/messages.js"
import { AwayNote } from "./AwayNote"
import { TimerRing } from "./TimerRing"
import type { Clock } from "./TimerRing"
import "./card.css"

/** Plain props, so this imports nothing from a screen. `captured` is the caller's row of taken stones. */
export const PlayerCard = ({
	seat,
	name,
	left,
	captured,
	clock,
	active,
	label,
	away,
}: {
	seat: "A" | "B"
	name: string
	left: number
	captured: ReactNode
	/** The ring and time left of this player. Null when no clock runs. */
	clock: Clock | null
	/** This player is to move. */
	active: boolean
	/** What the other seat shows: "Waiting", or the result once the match ends. */
	label: string | null
	/** Set while the player has no connection: when their reconnect window closes (epoch ms), or null if unknown. */
	away?: { deadline: number | null } | null
}) => (
	<section
		className="card"
		data-active={active}
		data-seat={seat}
		aria-label={m.card_label({ name, count: left })}
	>
		<div className="avatar" data-seat={seat} aria-hidden="true">
			{seat}
		</div>
		<div className="card-body">
			<div className="card-name">
				{name}
				<span className="card-left">{m.card_left({ count: left })}</span>
			</div>
			{away && <AwayNote deadline={away.deadline} />}
			{captured}
		</div>
		<CardBadge clock={clock} label={label} />
	</section>
)

/** The player's clock, or the label, or nothing. */
const CardBadge = ({ clock, label }: { clock: Clock | null; label: string | null }) => {
	if (clock) {
		return <TimerRing {...clock} />
	}
	if (label) {
		return <span className="pill">{label}</span>
	}
	return null
}
