import type { InviteIn } from "@damdaman/protocol"
import { useAtom } from "@effect/atom-solid"
import { createEffect, createMemo, createSignal, Show } from "solid-js"
import { useLobby } from "../lobby/store"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { TimerRing } from "../ui/TimerRing"
import { acceptingAtom } from "./accepting"
import { Avatar } from "./Avatar"
import { can, setupLabel } from "./lobby-messages"
import { SunButton } from "./SunButton"
import { useCountdown } from "./useCountdown"
import "./invite-dialog.css"
import "./lobby.css"

/** The exit plays for 150 ms, and the invite stays in the dialog until it is over. */
const EXIT_MS = 150

/** One invite: who sent it, the setup in one line, the ring, Decline and Accept. Mounted per invite, so each starts its own ring. */
const Body = (props: {
	invite: InviteIn
	canAnswer: boolean
	onAccept: () => void
	onDecline: () => void
}) => {
	const clock = useCountdown(props.invite.expiresAt)
	// Only Accept stops at 0. Decline stays: if the inviter's `closeInvite` was lost, this copy lingers, and the modal
	// leaves no other way out. Declining a closed invite is harmless: the server answers `invite:closed`.
	const canAccept = () => props.canAnswer && clock().seconds > 0
	return (
		<>
			<div class="invite-head">
				<Avatar name={props.invite.from.name} seat="B" />
				<div class="invite-who">
					<h2 id="invite-dialog-title" class="invite-title">
						{m.invite_invites_you({ name: props.invite.from.name })}
					</h2>
					<p class="invite-sub">{setupLabel(props.invite.setup)}</p>
				</div>
				<TimerRing
					seconds={clock().seconds}
					fraction={clock().fraction}
					warning={clock().warning}
				/>
			</div>
			<div class="invite-actions">
				<Button.Slate disabled={!props.canAnswer} onClick={() => props.onDecline()}>
					{m.common_decline()}
				</Button.Slate>
				{/* Focus starts here: the one thing the player came to do. */}
				<SunButton data-autofocus disabled={!canAccept()} onClick={() => props.onAccept()}>
					{m.common_accept()}
				</SunButton>
			</div>
		</>
	)
}

/**
 * The invite that reached this player, as a modal dialog over any screen (it is mounted once, in the App). It shows
 * the oldest invite held, and the next one takes its place when that closes. A native `<dialog>`: Escape declines,
 * Tab stays inside, and focus goes back to where it was. It fades in from `scale(0.95)` in 200 ms and out in 150 ms,
 * centred. With reduced motion it only fades.
 */
export const InviteDialog = () => {
	const lobby = useLobby()
	const [accepting, setAccepting] = useAtom(() => acceptingAtom)
	const invite = () => lobby.state().invitesIn[0] ?? null
	// The last invite, kept through the exit so the dialog does not empty while it fades.
	const [last, setLast] = createSignal<InviteIn | null>(null)
	// Another invite is another Body, but the same one delivered again keeps its Body and its ring.
	const shown = createMemo(() => invite() ?? last(), {
		equals: (a, b) => a?.inviteId === b?.inviteId,
	})
	let dialog: HTMLDialogElement | undefined
	const inviteId = createMemo(() => invite()?.inviteId)
	createEffect(invite, (next) => {
		if (next !== null) {
			setLast(next)
		}
	})
	createEffect(inviteId, (id) => {
		const el = dialog
		if (!el) {
			return
		}
		if (id === undefined) {
			el.close()
			const timer = setTimeout(() => setLast(null), EXIT_MS)
			return () => clearTimeout(timer)
		}
		if (!el.open) {
			el.showModal()
		}
		el.querySelector<HTMLElement>("[data-autofocus]")?.focus()
	})

	const canAnswer = () =>
		can(lobby.state().status, lobby.state().connection, accepting() !== null).answer
	return (
		<dialog
			ref={(node) => (dialog = node)}
			class="invite-dialog"
			aria-labelledby="invite-dialog-title"
			// Escape declines. The dialog goes when the server drops the invite.
			onCancel={(event) => {
				event.preventDefault()
				const current = invite()
				if (current !== null && canAnswer()) {
					lobby.actions.declineInvite(current.inviteId)
				}
			}}
			// A browser may close it anyway (a second Escape). The invite is still waiting, so it comes back.
			onClose={() => {
				if (invite() !== null && dialog?.open === false) {
					dialog.showModal()
				}
			}}
		>
			<Show when={shown()} keyed>
				{(current) => (
					<div class="invite-dialog-inner">
						<Body
							invite={current}
							canAnswer={canAnswer() && invite() !== null}
							onAccept={() => {
								setAccepting(current.inviteId)
								lobby.actions.acceptInvite(current.inviteId)
							}}
							onDecline={() => lobby.actions.declineInvite(current.inviteId)}
						/>
					</div>
				)}
			</Show>
		</dialog>
	)
}
