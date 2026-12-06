import { useAtomValue } from "@effect/atom-react"
import { DevSignIn } from "./DevSignIn"
import { Link } from "./Link"
import { MatchScreen } from "./MatchScreen"
import { routeAtom, routes, screens, useRouteSync } from "./router"
import type { Route } from "./router"

// Empty screens: each renders its title until its phase builds it.
const Screen = ({ route }: { route: Route }) => <h1>{screens[route].title}</h1>

export const App = () => {
	useRouteSync()
	const route = useAtomValue(routeAtom)
	// The match screen fills the page and has its own way out.
	if (route === "match") {
		return <MatchScreen />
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
			{route === "landing" && import.meta.env.DEV && <DevSignIn />}
		</main>
	)
}
