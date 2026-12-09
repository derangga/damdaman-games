import type { Seat } from "@damdaman/engine"
import { Repeat, Show } from "solid-js"
import { m } from "../paraglide/messages.js"

/**
 * The stones this seat has taken, drawn as the other seat's stones, on one line so the card keeps its height
 * and the board keeps its room. Past 10 the word goes, so 16 dots still fit on a 360 px phone.
 */
export const CapturedStones = (props: { seat: Seat; count: number }) => (
	<div class="captured" role="img" aria-label={m.captured_aria({ count: props.count })}>
		<Show when={props.count <= 10}>
			<span class="captured-label" aria-hidden="true">
				{m.captured_label()}
			</span>
		</Show>
		<Repeat count={props.count}>
			{() => <span class="dot" data-seat={props.seat === "A" ? "B" : "A"} aria-hidden="true" />}
		</Repeat>
		<Show when={props.count === 0}>
			<span class="captured-none" aria-hidden="true">
				{m.captured_none()}
			</span>
		</Show>
	</div>
)
