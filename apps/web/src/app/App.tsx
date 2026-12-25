import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-solid"
import { createEffect, createMemo, Match, Show, Switch } from "solid-js"
import { fetchMe } from "../auth/api"
import { meCache } from "../auth/cache"
import { playSound } from "../audio/engine"
import { setMusic } from "../audio/music"
import { guestAtom } from "../auth/guest"
import { clearSignedInHint } from "../auth/hint"
import { friendsCache } from "../friends/cache"
import { hushed } from "./hushed"
import { historyCache } from "../history/cache"
import { useLobby } from "../lobby/store"
import { sceneDue } from "../match/opening"
import { nextRequeue } from "../match/start"
import { titlesCache } from "../titles/cache"
import { useSendPendingWins } from "../titles/new-titles"
import { dropUnowned } from "../titles/pending"
import { acceptingAtom } from "./accepting"
import { Alert } from "./Alert"
import { Friends } from "./Friends"
import { History } from "./History"
import { InviteDialog } from "./InviteDialog"
import { Landing } from "./Landing"
import { Lobby } from "./Lobby"
import { MatchScreen } from "./MatchScreen"
import "./navigation.css"
import { useInviteNotifications } from "../pwa/notify"
import { noticeMessage } from "./lobby-messages"
import { guestRedirect, landingRedirect } from "./redirect"
import { ReadingFrame } from "./ReadingFrame"
import { foundAtom, joinedAtom, lastRoomAtom, requeueAtom, sceneAtom, useOpenMatch } from "./room"
import { PrivacyPage } from "./PrivacyPage"
import { RulesPage } from "./RulesPage"
import { standalone } from "./screen-motion"
import { matchSearchAtom, routeAtom, useNavigate, useRouteSync } from "./router"
import type { Route } from "./router"
import { Settings } from "./Settings"
import { SettingsAccount } from "./SettingsAccount"
import { SettingsBoard } from "./SettingsBoard"
import { SettingsSound } from "./SettingsSound"
import { Setup } from "./Setup"
import { SettingsTitles } from "./SettingsTitles"
import { Shell } from "./Shell"
import { TutorialScreen } from "./TutorialScreen"

const Screen = (props: { route: Route }) => (
	<Switch>
		<Match when={props.route === "lobby"}>
			<Lobby />
		</Match>
		<Match when={props.route === "setup"}>
			<Setup />
		</Match>
		<Match when={props.route === "settings"}>
			<Settings />
		</Match>
		<Match when={props.route === "settingsAccount"}>
			<SettingsAccount />
		</Match>
		<Match when={props.route === "settingsBoard"}>
			<SettingsBoard />
		</Match>
		<Match when={props.route === "settingsSound"}>
			<SettingsSound />
		</Match>
		<Match when={props.route === "settingsTitles"}>
			<SettingsTitles />
		</Match>
		<Match when={props.route === "friends"}>
			<Friends />
		</Match>
		<Match when={props.route === "history"}>
			<History />
		</Match>
	</Switch>
)

const openRoutes = new Set<Route>(["landing", "rules", "privacy"])

/** Runs on the match screen too: an invite accepted during a game against the computer ends in a match. */
const LobbyWatcher = () => {
	const lobby = useLobby()
	const openMatch = useOpenMatch()
	const setLastRoom = useAtomSet(() => lastRoomAtom)
	const [held, setHeld] = useAtom(() => foundAtom)
	const setScene = useAtomSet(() => sceneAtom)
	const joined = useAtomValue(() => joinedAtom)
	const [requeue, setRequeue] = useAtom(() => requeueAtom)
	const [accepting, setAccepting] = useAtom(() => acceptingAtom)
	const matchFound = createMemo(() => lobby.state().matchFound)
	const status = createMemo(() => lobby.state().status)
	createEffect(matchFound, (found) => {
		if (found === null) {
			return
		}
		// The server sends it again to a socket that reopens, and the wait keeps its first start.
		if (held()?.roomId !== found.roomId) {
			setHeld({ ...found, origin: lobby.state().origin, at: Date.now() })
			setRequeue(null)
			// Before `openMatch`: the match screen reads it as it mounts.
			setScene(sceneDue(found, window.location, joined()))
		}
		setLastRoom(found.roomId)
		playSound("found")
		openMatch(found.roomId)
		lobby.actions.clearMatchFound()
	})
	createEffect(status, (next) => {
		if (next !== "in_match") {
			setLastRoom(null)
		}
	})
	createEffect(
		() => {
			const { connection, notice } = lobby.state()
			return {
				held: requeue(),
				status: status(),
				live: connection === "live",
				refused: notice?.kind === "error",
			}
		},
		({ held, status: current, live, refused }) => {
			if (held === null) {
				return
			}
			const next = refused && held.step === "sent" ? null : nextRequeue(held, current, live)
			if (next === held) {
				return
			}
			if (next?.step === "sent") {
				// An old error must not read as an answer to this join.
				lobby.actions.dismissNotice()
			}
			setRequeue(next)
			if (next?.step === "sent") {
				lobby.actions.joinQueue(next.mode, next.preset)
			}
		},
	)
	useSendPendingWins()
	useInviteNotifications(() => lobby.state().invitesIn)
	// A notice about something else is not an answer to Accept.
	createEffect(status, () => {
		setAccepting(null)
	})
	createEffect(
		() => ({ id: accepting(), invites: lobby.state().invitesIn }),
		({ id, invites }) => {
			if (id !== null && !invites.some((invite) => invite.inviteId === id)) {
				setAccepting(null)
			}
		},
	)
	const message = () => {
		const notice = lobby.state().notice
		return notice === null ? null : noticeMessage(notice)
	}
	return (
		<Alert
			message={message()}
			tone={lobby.state().notice?.kind === "error" ? "error" : "info"}
			onDismiss={() => lobby.actions.dismissNotice()}
		/>
	)
}

const Screens = (props: { route: Route }) => {
	const matchSearch = useAtomValue(() => matchSearchAtom)
	return (
		<Switch>
			<Match when={props.route === "match"}>
				{/* A match found during a game against the computer needs a fresh screen. */}
				<Show when={`match${matchSearch()}`} keyed>
					{(_search) => <MatchScreen />}
				</Show>
			</Match>
			<Match when={props.route === "tutorial"}>
				<TutorialScreen />
			</Match>
			<Match when={props.route === "landing"}>
				<Landing />
			</Match>
			<Match when={props.route === "rules" || props.route === "privacy"}>
				<ReadingFrame route={props.route}>
					<Switch>
						<Match when={props.route === "rules"}>
							<RulesPage />
						</Match>
						<Match when={props.route === "privacy"}>
							<PrivacyPage />
						</Match>
					</Switch>
				</ReadingFrame>
			</Match>
			<Match when={!standalone.has(props.route)}>
				<Shell route={props.route}>
					<Screen route={props.route} />
				</Shell>
			</Match>
		</Switch>
	)
}

export const App = () => {
	useRouteSync()
	const route = useAtomValue(() => routeAtom)
	const navigate = useNavigate()
	const guest = useAtomValue(() => guestAtom)
	const turnedAway = createMemo(() =>
		guest() ? guestRedirect({ route: route(), search: window.location.search }) : null,
	)
	createEffect(turnedAway, (to) => {
		if (to) {
			navigate(to, { replace: true })
		}
	})
	createEffect(route, (current) => {
		setMusic(!hushed.has(current))
	})
	// Read once: Landing removes `signin_error` from the URL.
	let firstSearch = window.location.search
	// The landing page shows at once, so a slow `fetchMe` never blanks it.
	createEffect(route, (current) => {
		if (current !== "landing") {
			firstSearch = ""
			return
		}
		// Every way a session ends lands here, so the next player never sees this one's data.
		historyCache.clear()
		meCache.clear()
		friendsCache.clear()
		titlesCache.clear()
		dropUnowned()
		// `fetchMe` below marks it again if the session is still alive.
		clearSignedInHint()
		let stale = false
		void fetchMe()
			.catch(() => null)
			.then((me) => {
				if (stale) {
					return
				}
				const to = landingRedirect({ route: current, search: firstSearch, signedIn: me !== null })
				if (to) {
					navigate(to, { replace: true })
				}
			})
		return () => {
			stale = true
		}
	})

	return (
		<>
			<Show when={!openRoutes.has(route()) && !guest()}>
				<LobbyWatcher />
				<InviteDialog />
			</Show>
			<Screens route={turnedAway() ?? route()} />
		</>
	)
}
