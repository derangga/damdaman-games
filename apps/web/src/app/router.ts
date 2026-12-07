import { useAtomSet } from "@effect/atom-react"
import { Atom } from "effect/reactivity"
import { useCallback, useEffect } from "react"
import { m } from "../paraglide/messages.js"

export const screens = {
	landing: { path: "/", title: () => "Dam-daman" },
	lobby: { path: "/lobby", title: m.title_lobby },
	setup: { path: "/setup", title: m.title_setup },
	match: { path: "/match", title: m.title_match },
	history: { path: "/history", title: m.nav_history },
	settings: { path: "/settings", title: m.nav_settings },
} as const

export type Route = keyof typeof screens

// Object.keys widens to string. `screens` is a literal object, so its keys are exactly the routes.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
export const routes = Object.keys(screens) as Array<Route>

// An unknown path shows the landing screen.
const routeOf = (path: string): Route =>
	routes.find((route) => screens[route].path === path) ?? "landing"

export const routeAtom = Atom.make<Route>(routeOf(window.location.pathname))

/** Keeps routeAtom in step with the browser's back and forward buttons. */
export const useRouteSync = () => {
	const setRoute = useAtomSet(routeAtom)
	useEffect(() => {
		const onPopState = () => setRoute(routeOf(window.location.pathname))
		window.addEventListener("popstate", onPopState)
		return () => window.removeEventListener("popstate", onPopState)
	}, [setRoute])
}

export const useNavigate = () => {
	const setRoute = useAtomSet(routeAtom)
	return useCallback(
		(route: Route, options?: { replace?: boolean }) => {
			if (screens[route].path !== window.location.pathname) {
				// `replace` keeps Back from returning to a screen the player was sent away from.
				const change = options?.replace ? "replaceState" : "pushState"
				window.history[change](null, "", screens[route].path)
			}
			setRoute(route)
		},
		[setRoute],
	)
}
