import type { Element } from "solid-js"
import { Match, Show, Switch } from "solid-js"
import { m } from "../paraglide/messages.js"
import { AwayNote } from "./AwayNote"
import { TimerRing } from "./TimerRing"
import type { Clock } from "./TimerRing"
import "./card.css"

export const PlayerCard = (props: {
	seat: "A" | "B"
	name: string
	left: number
	captured: Element
	clock: Clock | null
	active: boolean
	label: string | null
	away?: { deadline: number | null } | null
}) => (
	<section
		class="card"
		data-active={props.active ? "true" : "false"}
		data-seat={props.seat}
		aria-label={m.card_label({ name: props.name, count: props.left })}
	>
		<div class="avatar" data-seat={props.seat} aria-hidden="true">
			{props.seat}
		</div>
		<div class="card-body">
			<div class="card-name">
				{props.name}
				<span class="card-left">{m.card_left({ count: props.left })}</span>
			</div>
			<Show when={props.away}>{(away) => <AwayNote deadline={away().deadline} />}</Show>
			{props.captured}
		</div>
		<CardBadge clock={props.clock} label={props.label} />
	</section>
)

const CardBadge = (props: { clock: Clock | null; label: string | null }) => (
	<Switch>
		<Match when={props.clock}>{(clock) => <TimerRing {...clock()} />}</Match>
		<Match when={props.label}>{(label) => <span class="pill">{label()}</span>}</Match>
	</Switch>
)
