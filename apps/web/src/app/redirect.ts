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
}: {
	path: string
	search: string
	hinted: boolean
}): "lobby" | null =>
	path === "/" ? landingRedirect({ route: "landing", signedIn: hinted, search }) : null
