import { For } from "solid-js"
import { clockText } from "../match/clock"
import { m } from "../paraglide/messages.js"
import "./card.css"

const RING = 2 * Math.PI * 28

export type Clock = { seconds: number; fraction: number; warning: boolean }

export const TimerRing = (props: Clock) => (
	<div
		class="ring"
		role="img"
		aria-label={m.ring_label({ seconds: props.seconds })}
		data-warning={props.warning ? "true" : "false"}
	>
		<svg viewBox="0 0 64 64" aria-hidden="true">
			<circle cx="32" cy="32" r="28" class="ring-track" />
			<circle
				cx="32"
				cy="32"
				r="28"
				class="ring-fill"
				stroke-dasharray={`${RING * props.fraction} ${RING}`}
			/>
		</svg>
		{/* A new span each second, so the warning seconds restart their pulse on every tick. */}
		<For each={[props.seconds]}>
			{(seconds) => (
				<span class="ring-seconds" aria-hidden="true">
					{clockText(seconds)}
				</span>
			)}
		</For>
	</div>
)
