import { Api } from "@damdaman/protocol"
import { HttpApiBuilder } from "effect/http-api"
import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServer from "effect/http/HttpServer"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import type { OAuthClients } from "../domain/oauth.ts"
import { providers } from "../oauth/providers.ts"
import { layerSession } from "./api.ts"
import { authGroup, sessionCookie } from "./auth.ts"
import { devGroup } from "./dev-match.ts"
import { friendsGroup } from "./friends.ts"
import { historyGroup } from "./history.ts"
import { invitesGroup } from "./invites.ts"
import { callback, start } from "./oauth.ts"
import { lobbySocket, roomSocket } from "./socket.ts"
import { usersGroup } from "./users.ts"

/**
 * Every route the Worker serves. The JSON routes are `Api.DamdamanApi`; the health check and the socket upgrades stay
 * on `HttpRouter.add`. `.env` loads for every stage, so `DEV_AUTH` alone must not open `/auth/dev` or `/api/dev/match`:
 * `Api.DevApi` needs `DEV_AUTH` and local dev (`alchemy dev`) together. Without both the router has no such routes,
 * and a request gets 404.
 */
export const layerRoutes = (options: {
	devAuth: boolean
	localDev: boolean
	sessionCookieSecure: boolean
	appOrigin: string
}) => {
	const cookie = sessionCookie(options.sessionCookieSecure)
	const session = layerSession(cookie)
	// The API's routes take the platform services of a file or an Etag response. None of these endpoints uses them.
	const platform = Layer.provide(HttpServer.layerServices)
	return Layer.mergeAll(
		HttpRouter.add("GET", "/api/health", HttpServerResponse.jsonUnsafe({ ok: true })),
		HttpApiBuilder.layer(Api.DamdamanApi).pipe(
			Layer.provide(
				Layer.mergeAll(
					authGroup(cookie, options.appOrigin),
					historyGroup,
					invitesGroup(options.appOrigin),
					usersGroup,
					friendsGroup(options.appOrigin),
				).pipe(Layer.provide(session)),
			),
			platform,
		),
		HttpRouter.add("GET", "/ws/lobby", lobbySocket(cookie, options.appOrigin)),
		HttpRouter.add("GET", "/ws/room", roomSocket(cookie, options.appOrigin)),
		...(options.devAuth && options.localDev
			? [
					HttpApiBuilder.layer(Api.DevApi).pipe(
						Layer.provide(devGroup(cookie).pipe(Layer.provide(session))),
						platform,
					),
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
