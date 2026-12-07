import type { InviteId, InviteIn, InviteOut, UserId } from "@damdaman/protocol"
import { useState } from "react"
import { Button } from "../ui/Button"
import { TimerRing } from "../ui/TimerRing"
import { inviteUrl } from "../lobby/link"
import { m } from "../paraglide/messages.js"
import { Avatar } from "./Avatar"
import { formatLeft, secondsLeft, setupLabel } from "./lobby-messages"
import { SunButton } from "./SunButton"
import { useNow } from "./useNow"
import "./lobby.css"

/** An invite that reaches a player lasts 60 seconds, the same time an opened link has left. */
const ANSWER_SECONDS = 60

/** An invite sent to this player. The ring counts down; its label is not live, so a screen reader is not read to every second. */
export const InviteCard = ({
	invite,
	canAnswer,
	onAccept,
	onDecline,
}: {
	invite: InviteIn
	canAnswer: boolean
	onAccept: (id: InviteId) => void
	onDecline: (id: InviteId) => void
}) => {
	const seconds = secondsLeft(invite.expiresAt, useNow())
	return (
		<section
			className="invite-card invite-row"
			aria-label={m.invite_label_in({ name: invite.from.name })}
		>
			<div className="invite-head">
				<Avatar name={invite.from.name} seat="B" />
				<div className="invite-who">
					<div className="invite-title">{m.invite_invites_you({ name: invite.from.name })}</div>
					<div className="invite-sub">{setupLabel(invite.setup)}</div>
				</div>
				<TimerRing
					seconds={seconds}
					fraction={Math.min(1, seconds / ANSWER_SECONDS)}
					warning={seconds <= 5}
				/>
			</div>
			<div className="invite-actions">
				<Button.Slate
					disabled={!canAnswer || seconds === 0}
					onClick={() => onDecline(invite.inviteId)}
				>
					{m.common_decline()}
				</Button.Slate>
				<SunButton disabled={!canAnswer || seconds === 0} onClick={() => onAccept(invite.inviteId)}>
					{m.common_accept()}
				</SunButton>
			</div>
		</section>
	)
}

/** The invite this player sent: its link to share, how long it lasts, who opened it, and Cancel. */
export const InviteLinkCard = ({
	invite,
	from,
	canCancel,
	onCancel,
}: {
	invite: InviteOut
	from: UserId | null
	canCancel: boolean
	onCancel: (id: InviteId) => void
}) => {
	const seconds = secondsLeft(invite.expiresAt, useNow())
	const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle")
	const url =
		from === null ? null : inviteUrl(window.location.origin, { from, inviteId: invite.inviteId })

	const copyLink = async () => {
		if (url === null) {
			return
		}
		try {
			await navigator.clipboard.writeText(url)
			setCopy("copied")
		} catch {
			setCopy("failed")
		}
	}
	const share = async () => {
		if (url === null) {
			return
		}
		try {
			await navigator.share({ title: "Dam-daman", text: m.invite_share_text(), url })
		} catch {
			// The player closed the share sheet, or the browser refused: Copy is still there.
		}
	}

	return (
		<section className="invite-card invite-out" aria-label={m.invite_label_out()}>
			<div className="invite-head">
				{invite.to === null ? null : <Avatar name={invite.to.name} seat="B" />}
				<div className="invite-who">
					<div className="invite-title">
						{invite.to === null
							? m.invite_a_friend()
							: m.invite_opened_your({ name: invite.to.name })}
					</div>
					<div className="invite-sub">
						{invite.to === null
							? m.invite_link_works({ setup: setupLabel(invite.setup), time: formatLeft(seconds) })
							: m.invite_time_to_answer({
									setup: setupLabel(invite.setup),
									time: formatLeft(seconds),
								})}
					</div>
				</div>
			</div>
			{invite.to === null && <p className="invite-hint">{m.invite_send_hint()}</p>}
			{url === null ? (
				<p className="invite-hint">{m.invite_getting_link()}</p>
			) : (
				<>
					<input
						className="invite-url"
						aria-label={m.invite_link_label()}
						readOnly
						value={url}
						onFocus={(event) => event.currentTarget.select()}
					/>
					<div className="invite-actions">
						{"share" in navigator && (
							<SunButton onClick={() => void share()}>{m.invite_share()}</SunButton>
						)}
						<Button.Slate onClick={() => void copyLink()}>
							{copy === "copied" ? m.invite_copied() : m.invite_copy()}
						</Button.Slate>
					</div>
					{copy === "failed" && (
						<p className="invite-hint" role="status">
							{m.invite_copy_failed()}
						</p>
					)}
				</>
			)}
			<Button.Slate disabled={!canCancel} onClick={() => onCancel(invite.inviteId)}>
				{m.invite_cancel()}
			</Button.Slate>
		</section>
	)
}
