import { Api, RoomId } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { acceptWebSocketPair } from "alchemy/Workers/Workerd/WebSocket"
import { Effect, Schema } from "effect"
import * as Headers from "effect/http/Headers"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"
import { CLOSE } from "../domain/room.ts"
import { SocketLimiter } from "../services/rate-limit.ts"
import { RoomNs } from "../services/room-ns.ts"
import type { RpcFailed } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { failed, onlyD1, unavailable } from "./respond.ts"

export class BadOrigin extends Schema.TaggedError<BadOrigin>()("BadOrigin", {
	origin: Schema.String,
}) {}

class BadRoomId extends Schema.TaggedError<BadRoomId>()("BadRoomId", {}) {}

const RoomQuery = Schema.Struct({ id: RoomId })

const forwarded = (request: HttpServerRequest.HttpServerRequest, userId: UserId) =>
	request.modify({
		headers: Headers.remove(Headers.set(request.headers, "x-user-id", userId), "cookie"),
	})

/** A request with no Origin header is refused too: browsers always send one. */
export const checkOrigin = (allowed: string, origin: string | undefined) =>
	allowed.split(",").some((one) => one.trim() === origin)
		? Effect.void
		: Effect.fail(new BadOrigin({ origin: origin ?? "" }))

/** The signed-in user of a write that came from our own pages. */
export const writer = Effect.fn("http.writer")(function* (appOrigin: string) {
	const request = yield* HttpServerRequest.HttpServerRequest
	yield* checkOrigin(appOrigin, request.headers.origin)
	return (yield* Api.CurrentSession).userId
})

// A browser hides the status of a refused upgrade but shows a close code, so accept it and close at once.
const refuseSocket = Effect.gen(function* () {
	const [response, socket] = yield* acceptWebSocketPair({
		acceptWebSocket: (ws) => Effect.sync(() => ws.ws.accept()),
	})
	yield* socket.close(CLOSE.rateLimited, "too many connections")
	return response
})

// The objects trust `x-user-id`, so no socket route may reach one another way: `forwarded` drops `Cookie` and
// overwrites any value the client sent. The rate limit is per user, so it runs after the session check.
const socketUpgrade = <R>(options: {
	readonly name: string
	readonly cookie: SessionCookie
	readonly appOrigin: string
	readonly unavailable: string
	/** Sends the forwarded request to the object. A failure other than `RpcFailed` must be answered here. */
	readonly forward: (
		userId: UserId,
		request: HttpServerRequest.HttpServerRequest,
	) => Effect.Effect<HttpServerResponse.HttpServerResponse, RpcFailed, R>
}) =>
	Effect.fn(options.name)(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(options.appOrigin, request.headers.origin)
			const userId = yield* authenticate(options.cookie)
			yield* (yield* SocketLimiter).check(userId)
			// Retries only the call to the object, not the session lookup.
			return yield* options.forward(userId, forwarded(request, userId)).pipe(retryRpc)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.succeed(failed(403, "BadOrigin")),
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					RateLimited: () => refuseSocket,
					D1Failed: unavailable(503, "D1Failed"),
					RpcFailed: unavailable(502, options.unavailable),
				}),
			),
	)

export const roomSocket = (cookie: SessionCookie, appOrigin: string) =>
	socketUpgrade({
		name: "http.roomSocket",
		cookie,
		appOrigin,
		unavailable: "RoomUnavailable",
		forward: (_userId, request) =>
			Effect.gen(function* () {
				const { id } = yield* HttpServerRequest.schemaSearchParams(RoomQuery).pipe(
					Effect.mapError(() => new BadRoomId()),
				)
				return yield* RoomNs.use((rooms) => rooms.fetch(id, request))
			}).pipe(Effect.catchTag("BadRoomId", () => Effect.succeed(failed(400, "BadRoomId")))),
	})()

/** The User object comes from the session's id: no request parameter may name it. */
export const lobbySocket = (cookie: SessionCookie, appOrigin: string) =>
	socketUpgrade({
		name: "http.lobbySocket",
		cookie,
		appOrigin,
		unavailable: "UserUnavailable",
		forward: (userId, request) => UserNs.use((users) => users.fetch(userId, request)),
	})()
