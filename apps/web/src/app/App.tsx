import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react"
import { useEffect, useRef } from "react"
import { fetchMe } from "../auth/api"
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

/** The screens that need no session: no lobby socket, and no invite dialog. */
const openRoutes = new Set<Route>(["landing", "rules", "privacy"])

/**
 * Goes to the match when the lobby finds one, and shows what the lobby has to say. It runs on every screen that has the
 * lobby socket, the match screen too: an invite accepted during a game against the computer ends in a match.
 */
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
		<Alert
			message={notice && noticeMessage(notice)}
			tone={notice?.kind === "error" ? "error" : "info"}
			onDismiss={dismissNotice}
		/>
	)
}

/** The page for a route. The match screen fills the page, and so does the tutorial: no tab bar, their own way out. */
const Screens = ({ route }: { route: Route }) => {
	switch (route) {
		case "match":
			return <MatchScreen />
		case "tutorial":
			return <TutorialScreen />
		case "landing":
			return <Landing />
		// Read, not played: no shell, and no lobby socket, so it works signed in or out.
		case "rules":
		case "privacy":
			return (
				<ReadingFrame route={route}>
					{route === "rules" ? <RulesPage /> : <PrivacyPage />}
				</ReadingFrame>
			)
		default:
			return (
				<Shell route={route}>
					<Screen route={route} />
				</Shell>
			)
	}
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

	// Every other screen is signed in and holds the lobby socket. The invite dialog is mounted here, once, so it shows on
	// all of them: the shell, the tutorial and the match screen (the server sees a game against the computer as `idle`).
	return (
		<>
			{!openRoutes.has(route) && (
				<>
					<LobbyWatcher />
					<InviteDialog />
				</>
			)}
			<Screens route={route} />
		</>
	)
}
