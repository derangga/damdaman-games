import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-solid"
import { createEffect, createMemo, Match, Show, Switch } from "solid-js"
import { fetchMe } from "../auth/api"
import { meCache } from "../auth/cache"
import { friendsCache } from "../friends/cache"
import { historyCache } from "../history/cache"
import { useLobby } from "../lobby/store"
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
import { landingRedirect } from "./redirect"
import { ReadingFrame } from "./ReadingFrame"
import { lastRoomAtom, useOpenMatch } from "./room"
import { PrivacyPage } from "./PrivacyPage"
import { RulesPage } from "./RulesPage"
import { routeAtom, screens, useNavigate, useRouteSync } from "./router"
import type { Route } from "./router"
import { Settings } from "./Settings"
import { SettingsAccount } from "./SettingsAccount"
import { SettingsBoard } from "./SettingsBoard"
import { SettingsSound } from "./SettingsSound"
import { Setup } from "./Setup"
import { Shell } from "./Shell"
import { TutorialScreen } from "./TutorialScreen"

// Screens still empty render their title until their phase builds them.
const Screen = (props: { route: Route }) => (
	<Switch fallback={<h1>{screens[props.route].title()}</h1>}>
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
		<Match when={props.route === "friends"}>
			<Friends />
		</Match>
		<Match when={props.route === "history"}>
			<History />
		</Match>
	</Switch>
)

/** The screens that need no session: no lobby socket, and no invite dialog. */
const openRoutes = new Set<Route>(["landing", "rules", "privacy"])

/** The screens that fill the page, with no shell around them. Every other route is a shell route. */
const standalone = new Set<Route>(["match", "tutorial", "landing", "rules", "privacy"])

/**
 * Goes to the match when the lobby finds one, and shows what the lobby has to say. It runs on every screen that has the
 * lobby socket, the match screen too: an invite accepted during a game against the computer ends in a match.
 */
const LobbyWatcher = () => {
	const lobby = useLobby()
	const openMatch = useOpenMatch()
	const setLastRoom = useAtomSet(() => lastRoomAtom)
	const [accepting, setAccepting] = useAtom(() => acceptingAtom)
	// Memos, so an effect runs when its own part of the state changes, not on every change of the state.
	const matchFound = createMemo(() => lobby.state().matchFound)
	const status = createMemo(() => lobby.state().status)
	createEffect(matchFound, (found) => {
		if (found === null) {
			return
		}
		// Kept, because a player who leaves the match screen needs the room to return to.
		setLastRoom(found.roomId)
		openMatch(found.roomId)
		lobby.actions.clearMatchFound()
	})
	// The room is only worth keeping while the player is in a match.
	createEffect(status, (next) => {
		if (next !== "in_match") {
			setLastRoom(null)
		}
	})
	// A hidden tab cannot show the invite card, so the browser's own notification tells the player.
	useInviteNotifications(() => lobby.state().invitesIn)
	// Accept waits for an answer: a new status, or the accepted invite leaving the list. A notice about something else is not an answer.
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

/** The page for a route. The match screen fills the page, and so does the tutorial: no tab bar, their own way out. */
const Screens = (props: { route: Route }) => (
	<Switch>
		<Match when={props.route === "match"}>
			<MatchScreen />
		</Match>
		<Match when={props.route === "tutorial"}>
			<TutorialScreen />
		</Match>
		<Match when={props.route === "landing"}>
			<Landing />
		</Match>
		{/* Read, not played: no shell, and no lobby socket, so it works signed in or out. One frame for both pages. */}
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
		{/* One shell for every shell route, so it stays mounted as the player moves between its screens. */}
		<Match when={!standalone.has(props.route)}>
			<Shell route={props.route}>
				<Screen route={props.route} />
			</Shell>
		</Match>
	</Switch>
)

export const App = () => {
	useRouteSync()
	const route = useAtomValue(() => routeAtom)
	const navigate = useNavigate()
	// Read once: Landing removes `signin_error` from the URL after it shows the message.
	let firstSearch = window.location.search
	// A signed-in player on the landing page goes to the lobby, however they got there. The page shows at once, so a slow answer never blanks it.
	createEffect(route, (current) => {
		if (current !== "landing") {
			// Only the first load can carry a sign-in error. Later visits to the landing page have none.
			firstSearch = ""
			return
		}
		// Every way a session ends (sign out, delete, a 401 anywhere) lands here, so the next player never sees this one's data.
		historyCache.clear()
		meCache.clear()
		friendsCache.clear()
		// Set by the cleanup when the player moves on while we wait.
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

	// Every other screen is signed in and holds the lobby socket. The invite dialog is mounted here, once, so it shows on
	// all of them: the shell, the tutorial and the match screen (the server sees a game against the computer as `idle`).
	return (
		<>
			<Show when={!openRoutes.has(route())}>
				<LobbyWatcher />
				<InviteDialog />
			</Show>
			<Screens route={route()} />
		</>
	)
}
