import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import type { RoomId, UserId } from "@damdaman/protocol"
import * as Effect from "effect/Effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpRouter from "effect/http/HttpRouter"
import * as Layer from "effect/Layer"
import * as Predicate from "effect/Predicate"
import { AppConfig, OAuthEnv, oauthClients } from "./config.ts"
import { Database } from "./database.ts"
import { OAuthConfig } from "./domain/oauth.ts"
import { deleteExpiredSessions } from "./domain/auth.ts"
import { layerOAuthRoutes, layerRoutes } from "./http/routes.ts"
import RoomLive, { Room } from "./objects/room.ts"
import UserLive, { User } from "./objects/user.ts"
import type { Db } from "./services/db.ts"
import { layerD1 } from "./services/db-d1.ts"
import { layerRateLimit, SIGN_IN_LIMIT, SIGN_IN_NAMESPACE_ID } from "./services/rate-limit.ts"
import type { Limit } from "./services/rate-limit.ts"
import { RoomNs, RpcFailed } from "./services/room-ns.ts"
import { UserNs } from "./services/user-ns.ts"

/** A stub call that failed: the platform raised an error, or the object did not answer. */
const rpcFailed =
	(target: RoomId | UserId) =>
	<E>(error: E) =>
		new RpcFailed({ target, message: String(error) })

/** The Room namespace as the Worker's routes use it. A fresh room id cannot clash with an earlier match, so `InitConflict` is a bug and dies. */
const roomNs = (rooms: Effect.Success<typeof Room>): RoomNs["Service"] => ({
	init: (roomId, setup, seats, firstSeat) =>
		rooms
			.getByName(roomId)
			.init(setup, seats, firstSeat)
			.pipe(Effect.catchTag("InitConflict", Effect.die), Effect.mapError(rpcFailed(roomId))),
	// The Room is addressed by name, and the name is the room id.
	fetch: (roomId, request) =>
		rooms
			.getByName(roomId)
			.fetch(request)
			.pipe(Effect.mapError(rpcFailed(roomId))),
})

/** The User namespace as the Worker's routes use it. The User is addressed by name, and the name is the user id. */
const userNs = (users: Effect.Success<typeof User>): UserNs["Service"] => {
	return {
		fetch: (userId, request) =>
			users
				.getByName(userId)
				.fetch(request)
				.pipe(Effect.mapError(rpcFailed(userId))),
		// `StatusConflict` is the caller's to handle: only the platform's own errors become `RpcFailed`.
		claim: (userId, roomId) =>
			users
				.getByName(userId)
				.claim(roomId)
				.pipe(
					Effect.mapError((error) =>
						Predicate.isTagged(error, "StatusConflict") ? error : rpcFailed(userId)(error),
					),
				),
		notifyMatch: (userId, roomId, opponent) =>
			users
				.getByName(userId)
				.notifyMatch(roomId, opponent)
				.pipe(Effect.mapError(rpcFailed(userId))),
		moveRoom: (userId, oldId, newId) =>
			users
				.getByName(userId)
				.moveRoom(oldId, newId)
				.pipe(Effect.mapError(rpcFailed(userId))),
		release: (userId, roomId) =>
			users
				.getByName(userId)
				.release(roomId)
				.pipe(Effect.mapError(rpcFailed(userId))),
		setProfile: (userId, profile) =>
			users
				.getByName(userId)
				.setProfile(profile)
				.pipe(Effect.mapError(rpcFailed(userId))),
	}
}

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

export default class Worker extends Cloudflare.Worker<Worker>()(
	"Worker",
	{
		main: import.meta.url,
		compatibility: { date: "2026-11-17" },
		dev: { port: 1337, strictPort: true },
	},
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
		const limit: Limit = (options) => {
			const counted = signInLimit.limit(options)
			// `limit` only reads the Worker env. Its RuntimeContext requirement is a type artifact, so the cast is safe.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion
			return counted as Effect.Effect<Effect.Success<typeof counted>, Effect.Error<typeof counted>>
		}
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
					layerRateLimit(limit),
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
				RoomLive.pipe(Layer.provide(Cloudflare.D1.QueryDatabaseBinding)),
				UserLive.pipe(Layer.provide(Cloudflare.D1.QueryDatabaseBinding)),
				Cloudflare.D1.QueryDatabaseBinding,
				Cloudflare.Workers.RateLimitBinding,
				Cloudflare.Workers.CronEventSourceLive,
			),
		),
	),
) {}
