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
 * time left when the card appears, so it is keyed by the invite. Its label is not live, so a screen reader is not read to
 * every second.
 */
export const InviteWaitingCard = ({
	invite,
	canCancel,
	onCancel,
}: {
	invite: InviteOut
	canCancel: boolean
	onCancel: (id: InviteId) => void
}) => {
	const clock = useCountdown(invite.expiresAt)
	return (
		<section className="invite-card invite-out" aria-label={m.invite_label_out()}>
			<div className="invite-head">
				<Avatar name={invite.to.name} seat="B" />
				<div className="invite-who">
					<div className="invite-title">{m.invite_waiting_for({ name: invite.to.name })}</div>
					<div className="invite-sub">
						{m.invite_time_to_answer({
							setup: setupLabel(invite.setup),
							time: formatLeft(clock.seconds),
						})}
					</div>
				</div>
				<TimerRing {...clock} />
			</div>
			<Button.Slate disabled={!canCancel} onClick={() => onCancel(invite.inviteId)}>
				{m.invite_cancel()}
			</Button.Slate>
		</section>
	)
}
