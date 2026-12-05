import type { Seat } from "@damdaman/engine"

/**
 * The stones this seat has taken, drawn as the other seat's stones, on one line so the card keeps its height
 * and the board keeps its room. Past 10 the word goes, so 16 dots still fit on a 360 px phone.
 */
export const CapturedStones = ({ seat, count }: { seat: Seat; count: number }) => (
	<div className="captured" role="img" aria-label={`${count} captured`}>
		{count <= 10 ? (
			<span className="captured-label" aria-hidden="true">
				Captured
			</span>
		) : null}
		{Array.from({ length: count }, (_, i) => (
			<span key={i} className="dot" data-seat={seat === "A" ? "B" : "A"} aria-hidden="true" />
		))}
		{count === 0 ? (
			<span className="captured-none" aria-hidden="true">
				none
			</span>
		) : null}
	</div>
)
