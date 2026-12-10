import { signInProblemOf } from "../auth/signin"
import type { Route } from "./router"

/**
 * Where a signed-in player goes from a screen they open. Only the landing page redirects, and not
 * when the first load carried a sign-in error: the player must see that message. Kept apart from router.ts, which needs `window`.
 */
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

/**
 * Where a cold load starts when the sign-in hint can stand in for `GET /api/me`: only `/`, by the same rule as
 * `landingRedirect`. Null keeps the screen of the address.
 */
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
