import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react"
import { useEffect, useRef } from "react"
import { fetchMe } from "../auth/api"
import { useLobby } from "../lobby/store"
import { acceptingAtom } from "./accepting"
import { Alert } from "./Alert"
import { History } from "./History"
import { Landing } from "./Landing"
import { Link } from "./Link"
import { Lobby } from "./Lobby"
import { MatchScreen } from "./MatchScreen"
import { noticeMessage, setupLabel } from "./lobby-messages"
import { landingRedirect } from "./redirect"
import { lastRoomAtom, useOpenMatch } from "./room"
import { routeAtom, routes, screens, useNavigate, useRouteSync } from "./router"
import type { Route } from "./router"
import { Settings } from "./Settings"
import { Setup } from "./Setup"

// Screens still empty render their title until their phase builds them.
const Screen = ({ route }: { route: Route }) => {
	switch (route) {
		case "lobby":
			return <Lobby />
		case "setup":
			return <Setup />
		case "settings":
			return <Settings />
		case "history":
			return <History />
		default:
			return <h1>{screens[route].title}</h1>
	}
}

/** The screens that hold the lobby socket. Landing has no session, and the match screen must not be interrupted. */
const lobbyRoutes = new Set<Route>(["lobby", "setup", "settings", "history"])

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
					<p key={invite.inviteId}>
						{invite.from.name} invites you, {setupLabel(invite.setup)}
					</p>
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
	const first = useRef({ route, search: window.location.search, path: window.location.pathname })
	// A signed-in player on the landing page goes to the lobby. The page shows at once, so a slow answer never blanks it.
	useEffect(() => {
		if (first.current.route !== "landing") {
			return
		}
		void fetchMe()
			.catch(() => null)
			.then((me) => {
				// The player may have moved on while we waited. An invite link (`/i/...`) shows the landing page too.
				if (window.location.pathname !== first.current.path) {
					return
				}
				const to = landingRedirect({
					route: first.current.route,
					search: first.current.search,
					signedIn: me !== null,
				})
				if (to) {
					navigate(to, { replace: true })
				}
			})
	}, [navigate])

	// The match screen fills the page and has its own way out.
	if (route === "match") {
		return <MatchScreen />
	}
	if (route === "landing") {
		return <Landing />
	}
	return (
		<main>
			<nav>
				{routes.map((to) => (
					<Link key={to} to={to}>
						{screens[to].title}
					</Link>
				))}
			</nav>
			{lobbyRoutes.has(route) && <LobbyWatcher />}
			<Screen route={route} />
		</main>
	)
}
