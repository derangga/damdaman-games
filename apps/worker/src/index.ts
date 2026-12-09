import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpRouter from "effect/http/HttpRouter"
import * as Layer from "effect/Layer"
import { AppConfig, OAuthEnv, oauthClients } from "./config.ts"
import { Database } from "./database.ts"
import { OAuthConfig } from "./domain/oauth.ts"
import { deleteExpiredSessions } from "./domain/auth.ts"
import { layerOAuthRoutes, layerRoutes } from "./http/routes.ts"
import { roomNs, userNs } from "./namespaces.ts"
import MatchmakerLive from "./objects/matchmaker.ts"
import RoomLive, { Room } from "./objects/room.ts"
import UserLive, { User } from "./objects/user.ts"
import type { Db } from "./services/db.ts"
import { layerD1 } from "./services/db-d1.ts"
import {
	layerRateLimit,
	layerSearchLimit,
	layerSocketLimit,
	limitOf,
	SEARCH_LIMIT,
	SEARCH_NAMESPACE_ID,
	SIGN_IN_LIMIT,
	SIGN_IN_NAMESPACE_ID,
	SOCKET_LIMIT,
	SOCKET_NAMESPACE_ID,
} from "./services/rate-limit.ts"
import { RoomNs } from "./services/room-ns.ts"
import { UserNs } from "./services/user-ns.ts"

/** "Session lifetime": the daily cron deletes the sessions `findSession` already refuses. A failure is logged, and the next day retries. */
const sessionCleanup = (dbLayer: Layer.Layer<Db>) =>
	Effect.fn("worker.sessionCleanup")(
		function* () {
			yield* deleteExpiredSessions()
		},
		(effect) =>
			effect.pipe(
				Effect.provide(dbLayer),
				Effect.catchTag("D1Failed", (error) => Effect.logError("deleteExpiredSessions", error)),
			),
	)

const roomLive = RoomLive.pipe(Layer.provide(Cloudflare.D1.QueryDatabaseBinding))
// The User calls the Room to start an invited match, so it is built over the Room too.
const userLive = UserLive.pipe(
	Layer.provide(
		Layer.mergeAll(
			Cloudflare.D1.QueryDatabaseBinding,
			Cloudflare.Workers.RateLimitBinding,
			roomLive,
		),
	),
)

export default class Worker extends Cloudflare.Worker<Worker>()(
	"Worker",
	// `APP_DOMAIN` is set only for the stage that owns a custom domain (`bun run deploy:prod`). Unset, the Worker keeps its
	// workers.dev address, which is what `alchemy dev` and personal stages use. The domain's zone must already be in the account.
	Effect.gen(function* () {
		const domain = yield* Config.String("APP_DOMAIN").pipe(Config.withDefault(""))
		return {
			main: import.meta.url,
			compatibility: { date: "2026-11-17" },
			dev: { port: 1337, strictPort: true },
			domain: domain === "" ? undefined : domain,
			// The built site (`bun run build:web`), served from the same origin as the API. Relative to where alchemy runs, the repo root.
			assets: {
				directory: "apps/web/dist/client",
				// A deep link such as `/i/<UserId>/<InviteId>` gets the app shell.
				notFoundHandling: "single-page-application",
				// The API, the OAuth callbacks and the sockets always reach the Worker, never the app shell.
				runWorkerFirst: ["/api/*", "/auth/*", "/ws/*"],
			},
		} as const
	}),
	Effect.gen(function* () {
		const config = yield* AppConfig
		const d1 = yield* Cloudflare.D1.QueryDatabase(yield* Database)
		const rooms = yield* Room
		const users = yield* User
		const oauth = oauthClients(config.appOrigin, yield* OAuthEnv)
		const signInLimit = yield* Cloudflare.Workers.RateLimit("SIGN_IN_LIMIT", {
			namespaceId: SIGN_IN_NAMESPACE_ID,
			simple: SIGN_IN_LIMIT,
		})
		const socketLimit = yield* Cloudflare.Workers.RateLimit("SOCKET_LIMIT", {
			namespaceId: SOCKET_NAMESPACE_ID,
			simple: SOCKET_LIMIT,
		})
		const searchLimit = yield* Cloudflare.Workers.RateLimit("SEARCH_LIMIT", {
			namespaceId: SEARCH_NAMESPACE_ID,
			simple: SEARCH_LIMIT,
		})
		// `raw` only reads the Worker env. Its RuntimeContext requirement is a type artifact, so the cast is safe.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion
		const dbLayer = layerD1(d1.raw as Effect.Effect<D1Database>)
		// "Session lifetime": once a day, delete the sessions `findSession` already refuses. A failure waits for the next day.
		yield* Cloudflare.Workers.cron("0 3 * * *", sessionCleanup(dbLayer))
		const routes = Layer.mergeAll(
			layerRoutes(config),
			layerOAuthRoutes({ sessionCookieSecure: config.sessionCookieSecure, oauth }),
		).pipe(
			HttpRouter.provideRequest(
				Layer.mergeAll(
					dbLayer,
					Layer.succeed(RoomNs, roomNs(rooms)),
					Layer.succeed(UserNs, userNs(users)),
					Layer.succeed(OAuthConfig, oauth),
					layerRateLimit(limitOf(signInLimit)),
					layerSocketLimit(limitOf(socketLimit)),
					layerSearchLimit(limitOf(searchLimit)),
					FetchHttpClient.layer,
					SecureRandom.layerWebCrypto,
					Digest.layerWebCrypto,
				),
			),
		)
		return { fetch: yield* HttpRouter.toHttpEffect(routes) }
	}).pipe(
		Effect.provide(
			Layer.mergeAll(
				roomLive,
				userLive,
				// The Matchmaker calls the User and the Room, so it is built over both.
				MatchmakerLive.pipe(Layer.provide(Layer.mergeAll(roomLive, userLive))),
				Cloudflare.D1.QueryDatabaseBinding,
				Cloudflare.Workers.RateLimitBinding,
				Cloudflare.Workers.CronEventSourceLive,
			),
		),
	),
) {}
