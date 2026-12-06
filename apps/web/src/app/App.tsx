import { useAtomValue } from "@effect/atom-react"
import { useEffect, useRef } from "react"
import { fetchMe } from "../auth/api"
import { Landing } from "./Landing"
import { Link } from "./Link"
import { Lobby } from "./Lobby"
import { MatchScreen } from "./MatchScreen"
import { landingRedirect } from "./redirect"
import { routeAtom, routes, screens, useNavigate, useRouteSync } from "./router"
import type { Route } from "./router"
import { Settings } from "./Settings"

// Screens still empty render their title until their phase builds them.
const Screen = ({ route }: { route: Route }) => {
	switch (route) {
		case "lobby":
			return <Lobby />
		case "settings":
			return <Settings />
		default:
			return <h1>{screens[route].title}</h1>
	}
}

export const App = () => {
	useRouteSync()
	const route = useAtomValue(routeAtom)
	const navigate = useNavigate()
	// Read once: Landing removes `signin_error` from the URL after it shows the message.
	const first = useRef({ route, search: window.location.search })
	// A signed-in player on the landing page goes to the lobby. The page shows at once, so a slow answer never blanks it.
	useEffect(() => {
		if (first.current.route !== "landing") {
			return
		}
		void fetchMe()
			.catch(() => null)
			.then((me) => {
				// The player may have moved on while we waited.
				if (window.location.pathname !== screens.landing.path) {
					return
				}
				const to = landingRedirect({ ...first.current, signedIn: me !== null })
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
			<Screen route={route} />
		</main>
	)
}
