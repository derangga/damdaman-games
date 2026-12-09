import type { InviteIn } from "@damdaman/protocol"
import { useAtom } from "@effect/atom-react"
import { useEffect, useRef, useState } from "react"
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

/** One invite: who sent it, the setup in one line, the ring, Decline and Accept. Keyed by the invite, so each starts its own ring. */
const Body = ({
	invite,
	canAnswer,
	onAccept,
	onDecline,
}: {
	invite: InviteIn
	canAnswer: boolean
	onAccept: () => void
	onDecline: () => void
}) => {
	const clock = useCountdown(invite.expiresAt)
	// Only Accept stops at 0. Decline stays: if the inviter's `closeInvite` was lost, this copy lingers, and the modal
	// leaves no other way out. Declining a closed invite is harmless: the server answers `invite:closed`.
	const canAccept = canAnswer && clock.seconds > 0
	return (
		<>
			<div className="invite-head">
				<Avatar name={invite.from.name} seat="B" />
				<div className="invite-who">
					<h2 id="invite-dialog-title" className="invite-title">
						{m.invite_invites_you({ name: invite.from.name })}
					</h2>
					<p className="invite-sub">{setupLabel(invite.setup)}</p>
				</div>
				<TimerRing {...clock} />
			</div>
			<div className="invite-actions">
				<Button.Slate disabled={!canAnswer} onClick={onDecline}>
					{m.common_decline()}
				</Button.Slate>
				{/* Focus starts here: the one thing the player came to do. */}
				<SunButton data-autofocus disabled={!canAccept} onClick={onAccept}>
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
	const { state, actions } = useLobby()
	const [accepting, setAccepting] = useAtom(acceptingAtom)
	const invite = state.invitesIn[0] ?? null
	// The last invite, kept through the exit so the dialog does not empty while it fades.
	const [last, setLast] = useState(invite)
	if (invite !== null && invite.inviteId !== last?.inviteId) {
		setLast(invite)
	}
	const shown = invite ?? last
	const dialog = useRef<HTMLDialogElement>(null)
	const wanted = useRef(false)
	const inviteId = invite?.inviteId
	useEffect(() => {
		wanted.current = inviteId !== undefined
	}, [inviteId])
	useEffect(() => {
		const el = dialog.current
		if (!el) {
			return
		}
		if (inviteId === undefined) {
			el.close()
			const timer = setTimeout(() => setLast(null), EXIT_MS)
			return () => clearTimeout(timer)
		}
		if (!el.open) {
			el.showModal()
		}
		el.querySelector<HTMLElement>("[data-autofocus]")?.focus()
	}, [inviteId])

	const canAnswer = can(state.status, state.connection, accepting !== null).answer
	const decline = (id: InviteIn["inviteId"]) => actions.declineInvite(id)
	return (
		<dialog
			ref={dialog}
			className="invite-dialog"
			aria-labelledby="invite-dialog-title"
			// Escape declines. The dialog goes when the server drops the invite.
			onCancel={(event) => {
				event.preventDefault()
				if (invite !== null && canAnswer) {
					decline(invite.inviteId)
				}
			}}
			// A browser may close it anyway (a second Escape). The invite is still waiting, so it comes back.
			onClose={() => {
				if (wanted.current && dialog.current?.open === false) {
					dialog.current.showModal()
				}
			}}
		>
			{shown && (
				<div className="invite-dialog-inner">
					<Body
						key={shown.inviteId}
						invite={shown}
						canAnswer={canAnswer && invite !== null}
						onAccept={() => {
							setAccepting(shown.inviteId)
							actions.acceptInvite(shown.inviteId)
						}}
						onDecline={() => decline(shown.inviteId)}
					/>
				</div>
			)}
		</dialog>
	)
}
