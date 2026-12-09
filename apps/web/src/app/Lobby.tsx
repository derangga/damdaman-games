import type { UserStatus } from "@damdaman/protocol"
import { useAtom, useAtomValue } from "@effect/atom-solid"
import { createMemo, createSignal, For, Match, onSettled, Show, Switch } from "solid-js"
import { fetchMe } from "../auth/api"
import type { Me } from "../auth/api"
import { onlineForPanel } from "../friends/presence"
import { useFriends } from "../friends/use-friends"
import { detailLabel, opponentLabel } from "../history/format"
import { OutcomeChip } from "../history/OutcomeChip"
import { recentOf } from "../history/recent"
import { useHistory } from "../history/use-history"
import { useLobby } from "../lobby/store"
import type { Level } from "../match/bot"
import { m } from "../paraglide/messages.js"
import { useAskNotifications } from "../pwa/notify"
import { settingAtom } from "../settings/settings"
import { Button } from "../ui/Button"
import { acceptingAtom } from "./accepting"
import { DevPanel } from "./DevMatch"
import { Avatar } from "./Avatar"
import { InviteWaitingCard } from "./InviteCards"
import { LevelButtons } from "./LevelButtons"
import { Link } from "./Link"
import { PresenceLabel } from "./Presence"
import { can, connectionMessage } from "./lobby-messages"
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
			stroke-width="3"
			stroke-dasharray="5 4"
		/>
		<circle
			cx="24"
			cy="30"
			r="8"
			fill="var(--stone-b)"
			stroke="var(--stone-b-ring)"
			stroke-width="2.5"
		/>
		<path
			d="M24 14V4m-5 5 5-5 5 5"
			fill="none"
			stroke="currentColor"
			stroke-width="3"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	</svg>
)

/** The card's title and the line under it. */
const LearnText = (props: { title: string }) => (
	<div class="lobby-learn-text">
		<div class="lobby-learn-title" id="lobby-learn-title">
			{props.title}
		</div>
		<div class="lobby-learn-sub">{m.tutorial_offer_sub()}</div>
	</div>
)

/**
 * The tutorial's place in the lobby. While it is unseen, the card offers it with Start and Skip; Start leaves the setting
 * alone, Skip hides the offer for good. After that the card is one row that replays it.
 */
const LearnCard = (props: { offer: boolean; onStart: () => void; onSkip: () => void }) => (
	// The two cards are two branches, so the swap from the offer to the row mounts the row with its entrance.
	<Show
		when={props.offer}
		fallback={
			<button type="button" class="lobby-learn lobby-learn-row" onClick={() => props.onStart()}>
				<span class="lobby-learn-icon">
					<LearnIcon />
				</span>
				<LearnText title={m.lobby_tutorial()} />
				<svg class="lobby-learn-chevron" viewBox="0 0 24 24" aria-hidden="true">
					<path d="M9 5l7 7-7 7" />
				</svg>
			</button>
		}
	>
		<section class="lobby-learn lobby-learn-offer" aria-labelledby="lobby-learn-title">
			<div class="lobby-learn-head">
				<span class="lobby-learn-icon">
					<LearnIcon />
				</span>
				<LearnText title={m.tutorial_offer_title()} />
			</div>
			<div class="lobby-learn-actions">
				<SunButton onClick={() => props.onStart()}>{m.tutorial_offer_start()}</SunButton>
				<button type="button" class="lobby-learn-skip" onClick={() => props.onSkip()}>
					{m.tutorial_offer_skip()}
				</button>
			</div>
		</section>
	</Show>
)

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
			stroke-width="2"
		/>
		<path d="M12 7V3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
		<circle cx="9" cy="13" r="1.6" fill="currentColor" />
		<circle cx="15" cy="13" r="1.6" fill="currentColor" />
	</svg>
)

/**
 * One row that starts a game against the computer, in the tutorial row's style. A tap opens it into a card with one
 * button per level, in the tutorial offer's style.
 */
const ComputerRow = (props: { onPlay: (level: Level) => void }) => {
	const [open, setOpen] = createSignal(false)
	return (
		<Show
			when={open()}
			fallback={
				<button type="button" class="lobby-learn lobby-learn-row" onClick={() => setOpen(true)}>
					<span class="lobby-learn-icon">
						<ComputerIcon />
					</span>
					<div class="lobby-learn-text">
						<div class="lobby-learn-title">{m.lobby_play_computer()}</div>
						<div class="lobby-learn-sub">{m.lobby_computer_sub()}</div>
					</div>
					<svg class="lobby-learn-chevron" viewBox="0 0 24 24" aria-hidden="true">
						<path d="M9 5l7 7-7 7" />
					</svg>
				</button>
			}
		>
			<section class="lobby-learn" aria-label={m.lobby_play_computer()}>
				<div class="lobby-learn-head">
					<span class="lobby-learn-icon">
						<ComputerIcon />
					</span>
					<div class="lobby-learn-text">
						<div class="lobby-learn-title">{m.lobby_play_computer()}</div>
						<div class="lobby-learn-sub">{m.computer_choose_level()}</div>
					</div>
				</div>
				<div class="lobby-learn-actions">
					<LevelButtons onPick={(level) => props.onPlay(level)} />
				</div>
			</section>
		</Show>
	)
}

/** The queue's waiting state. It lives in the lobby, where Setup sends the player after "Find a match". */
const Waiting = (props: { canLeave: boolean; onLeave: () => void }) => (
	<section class="lobby-waiting" role="status" aria-label={m.lobby_waiting_label()}>
		<div class="lobby-spinner" aria-hidden="true" />
		<div>
			<div class="invite-title">{m.lobby_waiting_title()}</div>
			<div class="invite-sub">{m.lobby_waiting_sub()}</div>
		</div>
		<Button.Slate disabled={!props.canLeave} onClick={() => props.onLeave()}>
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
		stroke-width="2.2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M7 5l12 7-12 7z" fill="currentColor" />
	</svg>
)

/** How many matches the lobby lists. The History screen has the rest. */
const RECENT_COUNT = 3

/** The last matches, each linking to History. Nothing shows while they load, when the request fails, or when there are none. Phones do not show it: CSS hides it below 900px. */
const RecentMatches = () => {
	const history = useHistory()
	// Fixed at mount: "Today" and "Yesterday" do not need to tick while the lobby is open.
	const now = Date.now()
	const recent = createMemo(() => recentOf(history.entries(), RECENT_COUNT))
	return (
		<Show when={recent().length > 0}>
			<section class="lobby-recent" aria-labelledby="lobby-recent-title">
				<h2 id="lobby-recent-title">{m.lobby_recent_title()}</h2>
				<ul>
					<For each={recent()} keyed={(entry) => entry.roomId}>
						{(entry) => (
							<li>
								<Link to="history" class="lobby-recent-row">
									<OutcomeChip outcome={entry().outcome} />
									<div class="lobby-recent-text">
										<div class="lobby-recent-who">{opponentLabel(entry())}</div>
										<div class="lobby-recent-detail">{detailLabel(entry(), now)}</div>
									</div>
									<svg
										width="20"
										height="20"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2.2"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<path d="M9 5l7 7-7 7" />
									</svg>
								</Link>
							</li>
						)}
					</For>
				</ul>
			</section>
		</Show>
	)
}

/**
 * "Friends online": up to `PANEL_LIMIT` friends who are online or in a match, online first, and a link to the Friends
 * tab. It shows nothing until the first list arrives, so it never flashes empty. With nobody online it keeps the
 * heading, says so, and keeps the link. The list is fetched again every 20 seconds while the lobby is on screen.
 */
const FriendsOnline = () => {
	const friends = useFriends()
	const navigate = useNavigate()
	return (
		<Show when={friends.list()}>
			{(list) => {
				const online = createMemo(() => onlineForPanel(list().friends))
				return (
					<section class="lobby-friends" aria-labelledby="lobby-friends-title">
						<h2 id="lobby-friends-title">{m.friends_online_title()}</h2>
						<Show
							when={online().length > 0}
							fallback={<p class="lobby-friends-empty">{m.friends_online_empty()}</p>}
						>
							<ul>
								<For each={online()} keyed={(friend) => friend.userId}>
									{(friend) => (
										<li class="lobby-friends-row">
											<Avatar name={friend().name} />
											<div class="lobby-friends-text">
												<div class="lobby-friends-name">{friend().name}</div>
												<PresenceLabel presence={friend().presence} />
											</div>
											<Show
												when={friend().invitable}
												fallback={<span class="pill">{m.friends_busy()}</span>}
											>
												<Button.Slate
													onClick={() => navigate("setup", { search: `?to=${friend().userId}` })}
												>
													{m.invite_to_play()}
												</Button.Slate>
											</Show>
										</li>
									)}
								</For>
							</ul>
						</Show>
						<Link to="friends" class="lobby-friends-link">
							{m.friends_online_link()}
						</Link>
					</section>
				)
			}}
		</Show>
	)
}

/** What the player can do next: wait in the queue, return to a match, or start one. */
const Action = (props: {
	status: UserStatus
	room: string | null
	allowed: ReturnType<typeof can>
	onLeave: () => void
	onReturn: (roomId: string) => void
	onPlay: () => void
}) => (
	<Switch
		fallback={
			<div class="lobby-play">
				<SunButton
					disabled={!props.allowed.queue && !props.allowed.invite}
					onClick={() => props.onPlay()}
				>
					<span class="lobby-play-title">
						<PlayIcon />
						{m.nav_play()}
					</span>
					<span class="lobby-play-sub">{m.lobby_play_sub()}</span>
				</SunButton>
			</div>
		}
	>
		<Match when={props.status === "queued"}>
			<Waiting canLeave={props.allowed.live} onLeave={() => props.onLeave()} />
		</Match>
		<Match when={props.status === "in_match"}>
			<div class="lobby-play">
				<Show when={props.room} fallback={<p class="lobby-connection">{m.lobby_in_match()}</p>}>
					{(room) => (
						<SunButton onClick={() => props.onReturn(room())}>
							<span class="lobby-play-title">{m.lobby_return()}</span>
							<span class="lobby-play-sub">{m.lobby_return_sub()}</span>
						</SunButton>
					)}
				</Show>
			</div>
		</Match>
	</Switch>
)

export const Lobby = () => {
	const lobby = useLobby()
	useAskNotifications()
	const navigate = useNavigate()
	const [me, setMe] = createSignal<Me | null>(null)
	onSettled(() => {
		void fetchMe()
			.then(setMe)
			.catch(() => setMe(null))
	})

	const openMatch = useOpenMatch()
	const openComputer = useOpenComputer()
	const room = useAtomValue(() => lastRoomAtom)
	const accepting = useAtomValue(() => acceptingAtom)
	const [tutorial, setTutorial] = useAtom(() => tutorialAtom)
	const allowed = createMemo(() =>
		can(lobby.state().status, lobby.state().connection, accepting() !== null),
	)
	const problem = createMemo(() => connectionMessage(lobby.state().connection))
	// Another invite is another card, with its own ring. The same one delivered again keeps its card.
	const inviteOut = createMemo(() => lobby.state().inviteOut, {
		equals: (a, b) => a?.inviteId === b?.inviteId,
	})

	return (
		<div class="lobby">
			<header class="lobby-header">
				<Show when={me()}>{(user) => <Avatar name={user().name} />}</Show>
				<div>
					<div class="lobby-welcome">{m.lobby_welcome()}</div>
					<h1 class="lobby-name">{me()?.name ?? m.lobby_player()}</h1>
				</div>
			</header>

			<Show when={problem()}>
				{(text) => (
					<p class="lobby-connection" role="status">
						{text()}
					</p>
				)}
			</Show>

			<Show when={inviteOut()} keyed>
				{(invite) => (
					<InviteWaitingCard
						invite={invite}
						canCancel={allowed().live}
						onCancel={(id) => lobby.actions.cancelInvite(id)}
					/>
				)}
			</Show>

			{/* From 900px up this is the design's two columns: play on the left, learning on the right. */}
			<div class="lobby-grid">
				<div class="lobby-main">
					<Action
						status={lobby.state().status}
						room={room()}
						allowed={allowed()}
						onLeave={() => lobby.actions.leaveQueue()}
						onReturn={(roomId) => openMatch(roomId)}
						onPlay={() => navigate("setup")}
					/>
					<RecentMatches />
				</div>
				{/* Friends online fills the column the design gave it. Phones stack it under Play. */}
				<aside class="lobby-side">
					<FriendsOnline />
					<LearnCard
						offer={tutorial() === "unseen"}
						onStart={() => navigate("tutorial")}
						onSkip={() => setTutorial("skipped")}
					/>
					<ComputerRow onPlay={(level) => openComputer(level)} />
				</aside>
			</div>

			<Show when={import.meta.env.DEV}>
				<DevPanel />
			</Show>
		</div>
	)
}
