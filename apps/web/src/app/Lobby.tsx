import type { UserStatus } from "@damdaman/protocol"
import { useAtom, useAtomValue } from "@effect/atom-react"
import { useEffect, useState } from "react"
import { fetchMe } from "../auth/api"
import type { Me } from "../auth/api"
import { onlineForPanel } from "../friends/presence"
import { useFriends } from "../friends/use-friends"
import { detailLabel, opponentLabel } from "../history/format"
import { OutcomeChip } from "../history/OutcomeChip"
import { recentOf } from "../history/recent"
import { useHistory } from "../history/use-history"
import { openInvite } from "../lobby/api"
import { takePendingInvite } from "../lobby/link"
import { useLobby } from "../lobby/store"
import type { Level } from "../match/bot"
import { m } from "../paraglide/messages.js"
import { useAskNotifications } from "../pwa/notify"
import { settingAtom } from "../settings/settings"
import { Button } from "../ui/Button"
import { acceptingAtom } from "./accepting"
import { Alert } from "./Alert"
import { DevPanel } from "./DevMatch"
import { Avatar } from "./Avatar"
import { InviteCard, InviteLinkCard } from "./InviteCards"
import { LevelButtons } from "./LevelButtons"
import { Link } from "./Link"
import { PresenceLabel } from "./Presence"
import { can, connectionMessage, openMessage } from "./lobby-messages"
import { lastRoomAtom, useOpenComputer, useOpenMatch } from "./room"
import { useNavigate } from "./router"
import { SunButton } from "./SunButton"
import "./lobby.css"

const tutorialAtom = settingAtom("tutorial")

/** The guide's ring around a stone, with the arrow out of it: the tutorial's own mark. */
const LearnIcon = () => (
	<svg viewBox="7 2 34 46" aria-hidden="true">
		<circle
			cx="24"
			cy="30"
			r="15"
			fill="none"
			stroke="currentColor"
			strokeWidth="3"
			strokeDasharray="5 4"
		/>
		<circle
			cx="24"
			cy="30"
			r="8"
			fill="var(--stone-b)"
			stroke="var(--stone-b-ring)"
			strokeWidth="2.5"
		/>
		<path
			d="M24 14V4m-5 5 5-5 5 5"
			fill="none"
			stroke="currentColor"
			strokeWidth="3"
			strokeLinecap="round"
			strokeLinejoin="round"
		/>
	</svg>
)

/** The card's title and the line under it. */
const LearnText = ({ title }: { title: string }) => (
	<div className="lobby-learn-text">
		<div className="lobby-learn-title" id="lobby-learn-title">
			{title}
		</div>
		<div className="lobby-learn-sub">{m.tutorial_offer_sub()}</div>
	</div>
)

/**
 * The tutorial's place in the lobby. While it is unseen, the card offers it with Start and Skip; Start leaves the setting
 * alone, Skip hides the offer for good. After that the card is one row that replays it.
 */
const LearnCard = ({
	offer,
	onStart,
	onSkip,
}: {
	offer: boolean
	onStart: () => void
	onSkip: () => void
}) => {
	if (!offer) {
		return (
			<button type="button" className="lobby-learn lobby-learn-row" onClick={onStart}>
				<span className="lobby-learn-icon">
					<LearnIcon />
				</span>
				<LearnText title={m.lobby_tutorial()} />
				<svg className="lobby-learn-chevron" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M9 5l7 7-7 7" />
				</svg>
			</button>
		)
	}
	return (
		<section className="lobby-learn lobby-learn-offer" aria-labelledby="lobby-learn-title">
			<div className="lobby-learn-head">
				<span className="lobby-learn-icon">
					<LearnIcon />
				</span>
				<LearnText title={m.tutorial_offer_title()} />
			</div>
			<div className="lobby-learn-actions">
				<SunButton onClick={onStart}>{m.tutorial_offer_start()}</SunButton>
				<button type="button" className="lobby-learn-skip" onClick={onSkip}>
					{m.tutorial_offer_skip()}
				</button>
			</div>
		</section>
	)
}

/** A small machine face: the computer opponent's mark. */
const ComputerIcon = () => (
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<rect
			x="4"
			y="7"
			width="16"
			height="12"
			rx="3"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
		/>
		<path d="M12 7V3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
		<circle cx="9" cy="13" r="1.6" fill="currentColor" />
		<circle cx="15" cy="13" r="1.6" fill="currentColor" />
	</svg>
)

/**
 * One row that starts a game against the computer, in the tutorial row's style. A tap opens it into a card with one
 * button per level, in the tutorial offer's style.
 */
const ComputerRow = ({ onPlay }: { onPlay: (level: Level) => void }) => {
	const [open, setOpen] = useState(false)
	if (open) {
		return (
			<section className="lobby-learn" aria-label={m.lobby_play_computer()}>
				<div className="lobby-learn-head">
					<span className="lobby-learn-icon">
						<ComputerIcon />
					</span>
					<div className="lobby-learn-text">
						<div className="lobby-learn-title">{m.lobby_play_computer()}</div>
						<div className="lobby-learn-sub">{m.computer_choose_level()}</div>
					</div>
				</div>
				<div className="lobby-learn-actions">
					<LevelButtons onPick={onPlay} />
				</div>
			</section>
		)
	}
	return (
		<button type="button" className="lobby-learn lobby-learn-row" onClick={() => setOpen(true)}>
			<span className="lobby-learn-icon">
				<ComputerIcon />
			</span>
			<div className="lobby-learn-text">
				<div className="lobby-learn-title">{m.lobby_play_computer()}</div>
				<div className="lobby-learn-sub">{m.lobby_computer_sub()}</div>
			</div>
			<svg className="lobby-learn-chevron" viewBox="0 0 24 24" aria-hidden="true">
				<path d="M9 5l7 7-7 7" />
			</svg>
		</button>
	)
}

/** The queue's waiting state. It lives in the lobby, where Setup sends the player after "Find a match". */
const Waiting = ({ canLeave, onLeave }: { canLeave: boolean; onLeave: () => void }) => (
	<section className="lobby-waiting" role="status" aria-label={m.lobby_waiting_label()}>
		<div className="lobby-spinner" aria-hidden="true" />
		<div>
			<div className="invite-title">{m.lobby_waiting_title()}</div>
			<div className="invite-sub">{m.lobby_waiting_sub()}</div>
		</div>
		<Button.Slate disabled={!canLeave} onClick={onLeave}>
			{m.lobby_leave_queue()}
		</Button.Slate>
	</section>
)

/** The play triangle, the same one the shell's Play tab uses. */
const PlayIcon = () => (
	<svg
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		strokeWidth="2.2"
		strokeLinecap="round"
		strokeLinejoin="round"
		aria-hidden="true"
	>
		<path d="M7 5l12 7-12 7z" fill="currentColor" />
	</svg>
)

/** How many matches the lobby lists. The History screen has the rest. */
const RECENT_COUNT = 3

/** The last matches, each linking to History. Nothing shows while they load, when the request fails, or when there are none. Phones do not show it: CSS hides it below 900px. */
const RecentMatches = () => {
	const { entries } = useHistory()
	// Fixed at mount: "Today" and "Yesterday" do not need to tick while the lobby is open.
	const [now] = useState(() => Date.now())
	const recent = recentOf(entries, RECENT_COUNT)
	if (recent.length === 0) {
		return null
	}
	return (
		<section className="lobby-recent" aria-labelledby="lobby-recent-title">
			<h2 id="lobby-recent-title">{m.lobby_recent_title()}</h2>
			<ul>
				{recent.map((entry) => (
					<li key={entry.roomId}>
						<Link to="history" className="lobby-recent-row">
							<OutcomeChip outcome={entry.outcome} />
							<div className="lobby-recent-text">
								<div className="lobby-recent-who">{opponentLabel(entry)}</div>
								<div className="lobby-recent-detail">{detailLabel(entry, now)}</div>
							</div>
							<svg
								width="20"
								height="20"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								strokeWidth="2.2"
								strokeLinecap="round"
								strokeLinejoin="round"
								aria-hidden="true"
							>
								<path d="M9 5l7 7-7 7" />
							</svg>
						</Link>
					</li>
				))}
			</ul>
		</section>
	)
}

/**
 * "Friends online": up to `PANEL_LIMIT` friends who are online or in a match, online first, and a link to the Friends
 * tab. It shows nothing until the first list arrives, so it never flashes empty. With nobody online it keeps the
 * heading, says so, and keeps the link. The list is fetched again every 20 seconds while the lobby is on screen.
 */
const FriendsOnline = () => {
	const { list } = useFriends()
	if (list === null) {
		return null
	}
	const online = onlineForPanel(list.friends)
	return (
		<section className="lobby-friends" aria-labelledby="lobby-friends-title">
			<h2 id="lobby-friends-title">{m.friends_online_title()}</h2>
			{online.length === 0 ? (
				<p className="lobby-friends-empty">{m.friends_online_empty()}</p>
			) : (
				<ul>
					{online.map((friend) => (
						<li key={friend.userId} className="lobby-friends-row">
							<Avatar name={friend.name} />
							<div className="lobby-friends-text">
								<div className="lobby-friends-name">{friend.name}</div>
								<PresenceLabel presence={friend.presence} />
							</div>
						</li>
					))}
				</ul>
			)}
			<Link to="friends" className="lobby-friends-link">
				{m.friends_online_link()}
			</Link>
		</section>
	)
}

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
					<p className="lobby-connection">{m.lobby_in_match()}</p>
				) : (
					<SunButton onClick={() => onReturn(room)}>
						<span className="lobby-play-title">{m.lobby_return()}</span>
						<span className="lobby-play-sub">{m.lobby_return_sub()}</span>
					</SunButton>
				)}
			</div>
		)
	}
	return (
		<div className="lobby-play">
			<SunButton disabled={!allowed.queue && !allowed.invite} onClick={onPlay}>
				<span className="lobby-play-title">
					<PlayIcon />
					{m.nav_play()}
				</span>
				<span className="lobby-play-sub">{m.lobby_play_sub()}</span>
			</SunButton>
		</div>
	)
}

export const Lobby = () => {
	const { state, actions } = useLobby()
	useAskNotifications()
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
	const openComputer = useOpenComputer()
	const room = useAtomValue(lastRoomAtom)
	const [accepting, setAccepting] = useAtom(acceptingAtom)
	const [tutorial, setTutorial] = useAtom(tutorialAtom)
	const allowed = can(state.status, state.connection, accepting !== null)
	const problem = connectionMessage(state.connection)

	return (
		<div className="lobby">
			<header className="lobby-header">
				{me && <Avatar name={me.name} />}
				<div>
					<div className="lobby-welcome">{m.lobby_welcome()}</div>
					<h1 className="lobby-name">{me?.name ?? m.lobby_player()}</h1>
				</div>
			</header>

			{opened !== null && <Alert message={opened} onDismiss={() => setOpened(null)} />}
			{problem !== null && (
				<p className="lobby-connection" role="status">
					{problem}
				</p>
			)}

			{state.invitesIn.length > 0 && (
				<ul className="lobby-list" aria-label={m.lobby_invites_for_you()}>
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

			{/* From 900px up this is the design's two columns: play on the left, learning on the right. */}
			<div className="lobby-grid">
				<div className="lobby-main">
					<Action
						status={state.status}
						room={room}
						allowed={allowed}
						onLeave={actions.leaveQueue}
						onReturn={openMatch}
						onPlay={() => navigate("setup")}
					/>
					<RecentMatches />
				</div>
				{/* Friends online fills the column the design gave it. Phones stack it under Play. A new key swaps the offer for the row with its entrance. */}
				<aside className="lobby-side">
					<FriendsOnline />
					<LearnCard
						key={tutorial === "unseen" ? "offer" : "row"}
						offer={tutorial === "unseen"}
						onStart={() => navigate("tutorial")}
						onSkip={() => setTutorial("skipped")}
					/>
					<ComputerRow onPlay={openComputer} />
				</aside>
			</div>

			{import.meta.env.DEV && <DevPanel />}
		</div>
	)
}
