import type { PlayerCard } from "@damdaman/protocol"
import { Show } from "solid-js"
import type { Element } from "solid-js"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { Avatar } from "./Avatar"
import { SunButton } from "./SunButton"
import "./match-start.css"

const Person = (props: { name: string; seat: "A" | "B"; missing: boolean }) => (
	<div class="start-person" data-missing={props.missing ? "true" : "false"}>
		<div class="start-avatar">
			<Avatar name={props.name} seat={props.seat} />
		</div>
		<p>{props.name}</p>
	</div>
)

export const WaitingToStart = (props: {
	you: string
	opponent: PlayerCard
	missing: "them" | "you"
	/** Null hides the countdown. */
	seconds: number | null
}) => (
	<main class="start">
		<div class="start-people">
			<Person name={props.opponent.name} seat="B" missing={props.missing === "them"} />
			<Person name={props.you} seat="A" missing={props.missing === "you"} />
		</div>
		<div class="start-text">
			<h1 role="status">
				{props.missing === "them"
					? m.start_waiting_them({ name: props.opponent.name })
					: m.start_waiting_you()}
			</h1>
			<Show when={props.missing === "you"}>
				<p>{m.start_waiting_you_sub()}</p>
			</Show>
			<Show when={props.missing === "them" && props.seconds !== null}>
				<p>{m.start_seconds_left({ seconds: props.seconds ?? 0 })}</p>
			</Show>
		</div>
	</main>
)

const Cancelled = (props: { title: string; body: string; children: Element }) => (
	<main class="start">
		<div class="start-text" role="status">
			<h1>{props.title}</h1>
			<p>{props.body}</p>
		</div>
		<div class="start-buttons">{props.children}</div>
	</main>
)

export const FriendNoShow = (props: {
	name: string
	canInvite: boolean
	onInvite: () => void
	onLeave: () => void
}) => (
	<Cancelled title={m.start_no_show({ name: props.name })} body={m.start_no_show_invite()}>
		<SunButton disabled={!props.canInvite} onClick={() => props.onInvite()}>
			{m.start_invite_again()}
		</SunButton>
		<Button.Slate onClick={() => props.onLeave()}>{m.result_back()}</Button.Slate>
	</Cancelled>
)

export const PlayerNoShow = (props: { name: string; onFind: () => void; onLeave: () => void }) => (
	<Cancelled title={m.start_no_show({ name: props.name })} body={m.start_no_show_body()}>
		<SunButton onClick={() => props.onFind()}>{m.start_find_new()}</SunButton>
		<Button.Slate onClick={() => props.onLeave()}>{m.result_back()}</Button.Slate>
	</Cancelled>
)

export const CouldNotConnect = (props: { onFind: () => void; onLeave: () => void }) => (
	<Cancelled title={m.start_cannot_connect()} body={m.start_cannot_connect_body()}>
		<SunButton onClick={() => props.onFind()}>{m.start_find_new()}</SunButton>
		<Button.Slate onClick={() => props.onLeave()}>{m.result_back()}</Button.Slate>
	</Cancelled>
)
