import { signInProblemOf } from "../auth/signin"
import type { Route } from "./router"

/** A sign-in error stays on the landing page. Kept apart from router.ts, which needs `window`. */
export const landingRedirect = ({
	route,
	signedIn,
	search,
}: {
	route: Route
	signedIn: boolean
	search: string
}): "lobby" | null =>
	route === "landing" && signedIn && signInProblemOf(search) === null ? "lobby" : null

export const bootRedirect = ({
	path,
	search,
	hinted,
	guest,
}: {
	path: string
	search: string
	hinted: boolean
	guest: boolean
}): "lobby" | null =>
	path === "/" ? landingRedirect({ route: "landing", signedIn: hinted || guest, search }) : null

const signedInOnly = new Set<Route>([
	"friends",
	"history",
	"setup",
	"settingsAccount",
	"settingsTitles",
])

export const guestRedirect = ({
	route,
	search,
}: {
	route: Route
	search: string
}): "lobby" | null =>
	signedInOnly.has(route) || (route === "match" && new URLSearchParams(search).has("room"))
		? "lobby"
		: null
