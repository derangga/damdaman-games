import type { UserStatus } from "@damdaman/protocol"
import { useAtom, useAtomValue } from "@effect/atom-solid"
import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { guestAtom } from "../auth/guest"
import { useMe } from "../auth/use-me"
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
import { createPromptGate } from "../rating/gate"
import { recordDismiss } from "../rating/prompt"
import { RatingDialog } from "../rating/RatingDialog"
import { settingAtom } from "../settings/settings"
import { Button } from "../ui/Button"
import { UserPlusIcon } from "../ui/icons"
import { acceptingAtom } from "./accepting"
import { DevPanel } from "./DevMatch"
import { Avatar } from "./Avatar"
import { InviteWaitingCard } from "./InviteCards"
import { LevelButtons } from "./LevelButtons"
import { Link } from "./Link"
import { PresenceLabel } from "./Presence"
import { can, connectionMessage } from "./lobby-messages"
import { lastRoomAtom, requeueAtom, useOpenComputer, useOpenMatch } from "./room"
import { useNavigate } from "./router"
import { SunButton } from "./SunButton"
import "./lobby.css"

const tutorialAtom = settingAtom("tutorial")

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

const LearnText = (props: { title: string }) => (
	<div class="lobby-learn-text">
		<div class="lobby-learn-title" id="lobby-learn-title">
			{props.title}
		</div>
		<div class="lobby-learn-sub">{m.tutorial_offer_sub()}</div>
	</div>
)

const LearnCard = (props: { offer: boolean; onStart: () => void; onSkip: () => void }) => (
	// Two branches, so the row mounts fresh and plays its entrance.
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

const Waiting = (props: { canLeave: boolean; onLeave: () => void }) => (
	<section class="lobby-waiting" role="status" aria-label={m.lobby_waiting_label()}>
		<div class="lobby-spinner" aria-hidden="true" />
		<div>
			<div class="invite-title">{m.lobby_waiting_title()}</div>
			<div class="invite-sub">{m.lobby_waiting_sub()}</div>
		</div>
		<Button.Slate disabled={!props.canLeave} onClick={() => props.onLeave()}>
			{m.button_cancel()}
		</Button.Slate>
	</section>
)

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

const RECENT_COUNT = 3

const RecentMatches = () => {
	const history = useHistory()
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

/** Shows nothing before the first list arrives, so it never flashes empty. */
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

const Practice = () => {
	const navigate = useNavigate()
	const openComputer = useOpenComputer()
	const [tutorial, setTutorial] = useAtom(() => tutorialAtom)
	return (
		<>
			<LearnCard
				offer={tutorial() === "unseen"}
				onStart={() => navigate("tutorial")}
				onSkip={() => setTutorial("skipped")}
			/>
			<ComputerRow onPlay={(level) => openComputer(level)} />
		</>
	)
}

const GuestLobby = () => (
	<div class="lobby">
		<header class="lobby-header">
			<h1 class="lobby-name">{m.lobby_guest()}</h1>
		</header>
		<div class="lobby-grid">
			<div class="lobby-main">
				<Link to="landing" class="lobby-learn lobby-learn-row lobby-signin">
					<span class="lobby-learn-icon">
						<UserPlusIcon size={30} />
					</span>
					<span class="lobby-learn-text lobby-learn-title">{m.lobby_signin_card()}</span>
					<svg class="lobby-learn-chevron" viewBox="0 0 24 24" aria-hidden="true">
						<path d="M9 5l7 7-7 7" />
					</svg>
				</Link>
			</div>
			<aside class="lobby-side">
				<Practice />
			</aside>
		</div>
	</div>
)

const SignedInLobby = () => {
	const lobby = useLobby()
	useAskNotifications()
	const navigate = useNavigate()
	const { me, markRated } = useMe()
	const rating = createPromptGate({ me, invitesIn: () => lobby.state().invitesIn.length })
	createEffect(rating.open, (open) => {
		if (open) {
			rating.shown()
		}
	})

	const openMatch = useOpenMatch()
	const room = useAtomValue(() => lastRoomAtom)
	const [requeue, setRequeue] = useAtom(() => requeueAtom)
	const accepting = useAtomValue(() => acceptingAtom)
	const allowed = createMemo(() =>
		can(lobby.state().status, lobby.state().connection, accepting() !== null),
	)
	const problem = createMemo(() => connectionMessage(lobby.state().connection))
	// The same invite delivered again keeps its card and ring.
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

			<div class="lobby-grid">
				<div class="lobby-main">
					<Show when={requeue()?.missed}>
						{(name) => (
							<div class="lobby-no-show" role="status">
								<div class="invite-title">{m.start_no_show({ name: name() })}</div>
								<div class="invite-sub">{m.start_no_show_queue()}</div>
							</div>
						)}
					</Show>
					<Action
						status={requeue() === null ? lobby.state().status : "queued"}
						room={room()}
						allowed={allowed()}
						onLeave={() => {
							// A join not sent yet has nothing to leave, and the server would answer with an error.
							if (requeue()?.step !== "pending") {
								lobby.actions.leaveQueue()
							}
							setRequeue(null)
						}}
						onReturn={(roomId) => openMatch(roomId)}
						onPlay={() => navigate("setup")}
					/>
					<RecentMatches />
				</div>
				<aside class="lobby-side">
					<FriendsOnline />
					<Practice />
				</aside>
			</div>

			<Show when={import.meta.env.DEV}>
				<DevPanel />
			</Show>

			<RatingDialog
				open={rating.open()}
				onDismiss={() => {
					const user = me()
					if (user !== null) {
						recordDismiss(user.userId, Date.now())
					}
					rating.handle()
				}}
				onSent={() => {
					rating.sent()
					markRated()
				}}
				onDone={() => rating.handle()}
			/>
		</div>
	)
}

export const Lobby = () => {
	const guest = useAtomValue(() => guestAtom)
	return (
		<Show when={guest()} fallback={<SignedInLobby />}>
			<GuestLobby />
		</Show>
	)
}
