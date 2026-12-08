import { clockText } from "../match/clock"
import { m } from "../paraglide/messages.js"
import "./card.css"

const RING = 2 * Math.PI * 28

export type Clock = { seconds: number; fraction: number; warning: boolean }

/** One ring that empties as the time runs, with the time left in the middle as `m:ss`. Red near the end. */
export const TimerRing = ({ seconds, fraction, warning }: Clock) => (
	<div className="ring" role="img" aria-label={m.ring_label({ seconds })} data-warning={warning}>
		<svg viewBox="0 0 64 64" aria-hidden="true">
			<circle cx="32" cy="32" r="28" className="ring-track" />
			<circle
				cx="32"
				cy="32"
				r="28"
				className="ring-fill"
				strokeDasharray={`${RING * fraction} ${RING}`}
			/>
		</svg>
		{/* Keyed by the second, so the warning seconds restart their pulse on every tick. */}
		<span key={seconds} className="ring-seconds" aria-hidden="true">
			{clockText(seconds)}
		</span>
	</div>
)
