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
	rules: { path: "/rules", title: m.title_rules },
	privacy: { path: "/privacy", title: m.title_privacy },
} as const

export type Route = keyof typeof screens

// Object.keys widens to string. `screens` is a literal object, so its keys are exactly the routes.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
export const routes = Object.keys(screens) as Array<Route>

// An unknown path shows the landing screen.
const routeOf = (path: string): Route =>
	routes.find((route) => screens[route].path === path) ?? "landing"

/** Saved with each history entry that `useNavigate` makes, so a screen can tell that Back leads to another screen of this app. */
const APP_ENTRY = "damdaman"

/** Whether the page before this one belongs to the app. A page opened from a link or a typed address is not. */
export const cameFromApp = () => window.history.state === APP_ENTRY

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
				window.history[change](APP_ENTRY, "", screens[route].path)
				// A new screen starts at the top, not at the scroll position of the one the player left.
				window.scrollTo(0, 0)
			}
			setRoute(route)
		},
		[setRoute],
	)
}
