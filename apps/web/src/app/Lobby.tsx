import type { UserStatus } from "@damdaman/protocol"
import { useAtom, useAtomValue } from "@effect/atom-react"
import { useEffect, useState } from "react"
import { fetchMe } from "../auth/api"
import type { Me } from "../auth/api"
import { openInvite } from "../lobby/api"
import { takePendingInvite } from "../lobby/link"
import { useLobby } from "../lobby/store"
import { Button } from "../ui/Button"
import { acceptingAtom } from "./accepting"
import { Alert } from "./Alert"
import { DevPanel } from "./DevMatch"
import { Avatar } from "./Avatar"
import { InviteCard, InviteLinkCard } from "./InviteCards"
import { Link } from "./Link"
import { can, connectionMessage, openMessage } from "./lobby-messages"
import { lastRoomAtom, useOpenMatch } from "./room"
import { useNavigate } from "./router"
import { SunButton } from "./SunButton"
import "./lobby.css"

/** The queue's waiting state. It lives in the lobby, where Setup sends the player after "Find a match". */
const Waiting = ({ canLeave, onLeave }: { canLeave: boolean; onLeave: () => void }) => (
	<section className="lobby-waiting" role="status" aria-label="Waiting for a match">
		<div className="lobby-spinner" aria-hidden="true" />
		<div>
			<div className="invite-title">Looking for a player</div>
			<div className="invite-sub">We match you with someone who picked the same rules.</div>
		</div>
		<Button.Slate disabled={!canLeave} onClick={onLeave}>
			Leave the queue
		</Button.Slate>
	</section>
)

/** What the player can do next: wait in the queue, return to a match, or start one. */
const Action = ({
	status,
	room,
	allowed,
	onLeave,
	onReturn,
	onPlay,
}: {
	status: UserStatus
	room: string | null
	allowed: ReturnType<typeof can>
	onLeave: () => void
	onReturn: (roomId: string) => void
	onPlay: () => void
}) => {
	if (status === "queued") {
		return <Waiting canLeave={allowed.live} onLeave={onLeave} />
	}
	if (status === "in_match") {
		return (
			<div className="lobby-play">
				{room === null ? (
					<p className="lobby-connection">You are in a match. Open its link to return to it.</p>
				) : (
					<SunButton onClick={() => onReturn(room)}>
						<span className="lobby-play-title">Return to the match</span>
						<span className="lobby-play-sub">Your match is still going</span>
					</SunButton>
				)}
			</div>
		)
	}
	return (
		<div className="lobby-play">
			<SunButton disabled={!allowed.queue && !allowed.invite} onClick={onPlay}>
				<span className="lobby-play-title">Play</span>
				<span className="lobby-play-sub">Pick rules, then find a match</span>
			</SunButton>
		</div>
	)
}

export const Lobby = () => {
	const { state, actions } = useLobby()
	const navigate = useNavigate()
	const [me, setMe] = useState<Me | null>(null)
	// What happened when this page opened an invite link, until the player dismisses it.
	const [opened, setOpened] = useState<string | null>(null)

	useEffect(() => {
		void fetchMe()
			.then(setMe)
			.catch(() => setMe(null))
	}, [])

	// A link opened before sign-in was kept by the landing page. Open it now that the player has a session.
	useEffect(() => {
		const link = takePendingInvite()
		if (link !== null) {
			void openInvite(link).then((result) => setOpened(openMessage(result)))
		}
	}, [])

	const openMatch = useOpenMatch()
	const room = useAtomValue(lastRoomAtom)
	const [accepting, setAccepting] = useAtom(acceptingAtom)
	const allowed = can(state.status, state.connection, accepting !== null)
	const problem = connectionMessage(state.connection)

	return (
		<div className="lobby">
			<header className="lobby-header">
				{me && <Avatar name={me.name} />}
				<div>
					<div className="lobby-welcome">Welcome back</div>
					<h1 className="lobby-name">{me?.name ?? "Player"}</h1>
				</div>
			</header>

			{opened !== null && <Alert message={opened} onDismiss={() => setOpened(null)} />}
			{problem !== null && (
				<p className="lobby-connection" role="status">
					{problem}
				</p>
			)}

			{state.invitesIn.length > 0 && (
				<ul className="lobby-list" aria-label="Invites for you">
					{state.invitesIn.map((invite) => (
						<li key={invite.inviteId} className="lobby-arrive">
							<InviteCard
								invite={invite}
								canAnswer={allowed.answer}
								onAccept={(id) => {
									setAccepting(id)
									actions.acceptInvite(id)
								}}
								onDecline={actions.declineInvite}
							/>
						</li>
					))}
				</ul>
			)}

			{state.inviteOut !== null && (
				<InviteLinkCard
					invite={state.inviteOut}
					from={me?.userId ?? null}
					canCancel={allowed.live}
					onCancel={actions.cancelInvite}
				/>
			)}

			<Action
				status={state.status}
				room={room}
				allowed={allowed}
				onLeave={actions.leaveQueue}
				onReturn={openMatch}
				onPlay={() => navigate("setup")}
			/>

			<nav aria-label="More">
				<Link to="history">Match history</Link>
			</nav>

			{import.meta.env.DEV && <DevPanel />}
		</div>
	)
}
