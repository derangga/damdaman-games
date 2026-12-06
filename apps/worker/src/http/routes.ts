import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import type { OAuthClients } from "../domain/oauth.ts"
import { providers } from "../oauth/providers.ts"
import { devSignIn, logout, me, sessionCookie } from "./auth.ts"
import { devMatch } from "./dev-match.ts"
import { history } from "./history.ts"
import { openInvite } from "./invites.ts"
import { callback, start } from "./oauth.ts"
import { lobbySocket, roomSocket } from "./socket.ts"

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
		HttpRouter.add("GET", "/api/history", history(cookie)()),
		HttpRouter.add("POST", "/auth/logout", logout(cookie)()),
		HttpRouter.add("POST", "/api/invites/open", openInvite(cookie, options.appOrigin)()),
		HttpRouter.add("GET", "/ws/lobby", lobbySocket(cookie, options.appOrigin)),
		HttpRouter.add("GET", "/ws/room", roomSocket(cookie, options.appOrigin)),
		...(options.devAuth && options.localDev
			? [
					HttpRouter.add("POST", "/auth/dev", devSignIn(cookie)()),
					HttpRouter.add("POST", "/api/dev/match", devMatch(cookie)()),
				]
			: []),
	)
}

/**
 * The sign-in routes, for each provider that has an OAuth app. A provider without one has no routes and gets 404,
 * so a Worker with empty `GITHUB_CLIENT_ID` still boots. Apart from `layerRoutes` because these need `HttpClient` and
 * `OAuthConfig` from the request layer.
 */
export const layerOAuthRoutes = (options: {
	sessionCookieSecure: boolean
	oauth: OAuthClients
}) => {
	const cookie = sessionCookie(options.sessionCookieSecure)
	return Layer.mergeAll(
		Layer.empty,
		...providers.flatMap((provider) =>
			options.oauth[provider.name] === undefined
				? []
				: [
						HttpRouter.add("GET", `/auth/${provider.name}/start`, start(provider, cookie)()),
						HttpRouter.add("GET", `/auth/${provider.name}/callback`, callback(provider, cookie)()),
					],
		),
	)
}
