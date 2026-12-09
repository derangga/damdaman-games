import type { InviteId, InviteOut } from "@damdaman/protocol"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { TimerRing } from "../ui/TimerRing"
import { Avatar } from "./Avatar"
import { formatLeft, setupLabel } from "./lobby-messages"
import { useCountdown } from "./useCountdown"
import "./lobby.css"

/**
 * The invite this player sent, while the friend answers: the friend's card, the ring and Cancel. The ring counts from the
 * time left when the card appears, so mount it per invite (a keyed `<Show>`). Its label is not live, so a screen
 * reader is not read to every second.
 */
export const InviteWaitingCard = (props: {
	invite: InviteOut
	canCancel: boolean
	onCancel: (id: InviteId) => void
}) => {
	const clock = useCountdown(props.invite.expiresAt)
	return (
		<section class="invite-card invite-out" aria-label={m.invite_label_out()}>
			<div class="invite-head">
				<Avatar name={props.invite.to.name} seat="B" />
				<div class="invite-who">
					<div class="invite-title">{m.invite_waiting_for({ name: props.invite.to.name })}</div>
					<div class="invite-sub">
						{m.invite_time_to_answer({
							setup: setupLabel(props.invite.setup),
							time: formatLeft(clock().seconds),
						})}
					</div>
				</div>
				<TimerRing
					seconds={clock().seconds}
					fraction={clock().fraction}
					warning={clock().warning}
				/>
			</div>
			<Button.Slate
				disabled={!props.canCancel}
				onClick={() => props.onCancel(props.invite.inviteId)}
			>
				{m.invite_cancel()}
			</Button.Slate>
		</section>
	)
}
