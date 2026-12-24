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
import { callback, start } from "./oauth.ts"
import { ratingGroup } from "./rating.ts"
import { lobbySocket, roomSocket } from "./socket.ts"
import { titlesGroup } from "./titles.ts"
import { usersGroup } from "./users.ts"

// `.env` loads for every stage, so `DEV_AUTH` alone must not open the dev routes: they need local dev too.
export const layerRoutes = (options: {
	devAuth: boolean
	localDev: boolean
	sessionCookieSecure: boolean
	appOrigin: string
}) => {
	const cookie = sessionCookie(options.sessionCookieSecure)
	const session = layerSession(cookie)
	// The API's routes require the platform services for file and Etag responses, though no endpoint uses them.
	const platform = Layer.provide(HttpServer.layerServices)
	return Layer.mergeAll(
		HttpRouter.add("GET", "/api/health", HttpServerResponse.jsonUnsafe({ ok: true })),
		HttpApiBuilder.layer(Api.DamdamanApi).pipe(
			Layer.provide(
				Layer.mergeAll(
					authGroup(cookie, options.appOrigin),
					historyGroup,
					usersGroup,
					friendsGroup(options.appOrigin),
					ratingGroup(options.appOrigin),
					titlesGroup(options.appOrigin),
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

// A provider with no OAuth app gets no routes (404), so a Worker with an empty `GITHUB_CLIENT_ID` still boots.
// Separate from `layerRoutes` because these need `HttpClient` and `OAuthConfig` from the request layer.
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
