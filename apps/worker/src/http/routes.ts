import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import { devSignIn, me, sessionCookie } from "./auth.ts"
import { devMatch } from "./dev-match.ts"
import { roomSocket } from "./socket.ts"

/**
 * Every route the Worker serves. `.env` loads for every stage, so `DEV_AUTH` alone must not open
 * `/auth/dev` or `/api/dev/match`: the routes need `DEV_AUTH` and local dev (`alchemy dev`) together. Without both the
 * router has no such routes, and a request gets 404.
 */
export const layerRoutes = (options: {
	devAuth: boolean
	localDev: boolean
	sessionCookieSecure: boolean
	appOrigin: string
}) => {
	const cookie = sessionCookie(options.sessionCookieSecure)
	return Layer.mergeAll(
		HttpRouter.add("GET", "/api/health", HttpServerResponse.jsonUnsafe({ ok: true })),
		HttpRouter.add("GET", "/api/me", me(cookie)()),
		HttpRouter.add("GET", "/ws/room", roomSocket(cookie, options.appOrigin)()),
		...(options.devAuth && options.localDev
			? [
					HttpRouter.add("POST", "/auth/dev", devSignIn(cookie)()),
					HttpRouter.add("POST", "/api/dev/match", devMatch(cookie)()),
				]
			: []),
	)
}
