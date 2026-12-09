import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react"
import { useEffect, useRef } from "react"
import { fetchMe } from "../auth/api"
import { useLobby } from "../lobby/store"
import { acceptingAtom } from "./accepting"
import { Alert } from "./Alert"
import { Friends } from "./Friends"
import { History } from "./History"
import { Landing } from "./Landing"
import { Lobby } from "./Lobby"
import { MatchScreen } from "./MatchScreen"
import "./navigation.css"
import { useInviteNotifications } from "../pwa/notify"
import { inviteAnnouncement, noticeMessage } from "./lobby-messages"
import { landingRedirect } from "./redirect"
import { ReadingFrame } from "./ReadingFrame"
import { lastRoomAtom, useOpenMatch } from "./room"
import { PrivacyPage } from "./PrivacyPage"
import { RulesPage } from "./RulesPage"
import { routeAtom, screens, useNavigate, useRouteSync } from "./router"
import type { Route } from "./router"
import { Settings } from "./Settings"
import { Setup } from "./Setup"
import { Shell } from "./Shell"
import { TutorialScreen } from "./TutorialScreen"

// Screens still empty render their title until their phase builds them.
const Screen = ({ route }: { route: Route }) => {
	switch (route) {
		case "lobby":
			return <Lobby />
		case "setup":
			return <Setup />
		case "settings":
			return <Settings />
		case "friends":
			return <Friends />
		case "history":
			return <History />
		default:
			return <h1>{screens[route].title()}</h1>
	}
}

/**
 * The screens in the shell that hold the lobby socket. Landing has no session, and the match screen must not be
 * interrupted. The tutorial holds it too, outside the shell: it is practice, so a player still in the queue goes to the
 * match the lobby finds.
 */
const lobbyRoutes = new Set<Route>(["lobby", "setup", "friends", "settings", "history"])

/** Goes to the match when the lobby finds one, and shows what the lobby has to say. */
const LobbyWatcher = () => {
	const { state, actions } = useLobby()
	const openMatch = useOpenMatch()
	const setLastRoom = useAtomSet(lastRoomAtom)
	const [accepting, setAccepting] = useAtom(acceptingAtom)
	const { matchFound, notice, status, invitesIn } = state
	const { clearMatchFound, dismissNotice } = actions
	useEffect(() => {
		if (matchFound === null) {
			return
		}
		// Kept, because a player who leaves the match screen needs the room to return to.
		setLastRoom(matchFound.roomId)
		openMatch(matchFound.roomId)
		clearMatchFound()
	}, [matchFound, openMatch, setLastRoom, clearMatchFound])
	// The room is only worth keeping while the player is in a match.
	useEffect(() => {
		if (status !== "in_match") {
			setLastRoom(null)
		}
	}, [status, setLastRoom])
	// A hidden tab cannot show the invite card, so the browser's own notification tells the player.
	useInviteNotifications(invitesIn)
	// Accept waits for an answer: a new status, or the accepted invite leaving the list. A notice about something else is not an answer.
	useEffect(() => {
		setAccepting(null)
	}, [status, setAccepting])
	useEffect(() => {
		if (accepting !== null && !invitesIn.some((invite) => invite.inviteId === accepting)) {
			setAccepting(null)
		}
	}, [accepting, invitesIn, setAccepting])
	return (
		<>
			{/* A new card is added as a new line, so only new invites are read out. Muted players get this cue too. */}
			<div className="sr-only" role="status" aria-atomic="false">
				{invitesIn.map((invite) => (
					<p key={invite.inviteId}>{inviteAnnouncement(invite)}</p>
				))}
			</div>
			{notice && <Alert message={noticeMessage(notice)} onDismiss={dismissNotice} />}
		</>
	)
}

export const App = () => {
	useRouteSync()
	const route = useAtomValue(routeAtom)
	const navigate = useNavigate()
	// Read once: Landing removes `signin_error` from the URL after it shows the message.
	const firstSearch = useRef(window.location.search)
	// A signed-in player on the landing page goes to the lobby, however they got there. The page shows at once, so a slow answer never blanks it.
	useEffect(() => {
		if (route !== "landing") {
			// Only the first load can carry a sign-in error. Later visits to the landing page have none.
			firstSearch.current = ""
			return
		}
		// Set by the cleanup when the player moves on while we wait.
		let stale = false
		void fetchMe()
			.catch(() => null)
			.then((me) => {
				if (stale) {
					return
				}
				const to = landingRedirect({ route, search: firstSearch.current, signedIn: me !== null })
				if (to) {
					navigate(to, { replace: true })
				}
			})
		return () => {
			stale = true
		}
	}, [route, navigate])

	// The match screen fills the page and has its own way out.
	if (route === "match") {
		return <MatchScreen />
	}
	// A game like the match: the whole page, no tab bar, its own way out.
	if (route === "tutorial") {
		return (
			<>
				<LobbyWatcher />
				<TutorialScreen />
			</>
		)
	}
	if (route === "landing") {
		return <Landing />
	}
	// Read, not played: no shell, and no lobby socket, so it works signed in or out.
	if (route === "rules" || route === "privacy") {
		return (
			<ReadingFrame route={route}>
				{route === "rules" ? <RulesPage /> : <PrivacyPage />}
			</ReadingFrame>
		)
	}
	return (
		<Shell route={route}>
			{lobbyRoutes.has(route) && <LobbyWatcher />}
			<Screen route={route} />
		</Shell>
	)
}
