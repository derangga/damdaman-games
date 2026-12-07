import { RoomId } from "@damdaman/protocol"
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

/** The upgrade as the Room sees it: no `Cookie`, and `x-user-id` is the session's. The upgrade headers stay. */
const forwarded = (request: HttpServerRequest.HttpServerRequest, userId: UserId) =>
	request.modify({
		headers: Headers.remove(Headers.set(request.headers, "x-user-id", userId), "cookie"),
	})

/** `APP_ORIGIN` is a comma-separated list. A request with no Origin header is refused too: browsers always send one. */
export const checkOrigin = (allowed: string, origin: string | undefined) =>
	allowed.split(",").some((one) => one.trim() === origin)
		? Effect.void
		: Effect.fail(new BadOrigin({ origin: origin ?? "" }))

/**
 * "Rate limits": a browser hides the status of a refused upgrade but shows a close code, so the Worker accepts the
 * upgrade and closes the socket at once with `CLOSE.rateLimited`.
 */
const refuseSocket = Effect.gen(function* () {
	const [response, socket] = yield* acceptWebSocketPair({
		acceptWebSocket: (ws) => Effect.sync(() => ws.ws.accept()),
	})
	yield* socket.close(CLOSE.rateLimited, "too many connections")
	return response
})

/**
 * The upgrade both sockets share, and the security checks with it: the Origin, then the session, then the forward
 * without `Cookie` and with `x-user-id` set from the session, replacing any value the client sent. The objects trust
 * that header, so no socket route may reach one another way. `forward` is the only part that differs. A user over the
 * limit on upgrades ("Rate limits") is refused after the session check, because the limit is for each user.
 */
const socketUpgrade = <R>(options: {
	readonly name: string
	readonly cookie: SessionCookie
	readonly appOrigin: string
	/** The answer when the object does not respond. */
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
			// "Error policy": an RPC call is retried twice with 100 ms between tries. Only the call, not the session lookup.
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

/** GET /ws/room?id=: the room socket's upgrade. The Room never needs the session token, so it never gets it. */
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

/**
 * GET /ws/lobby: the lobby socket's upgrade, one for each tab. The User object is the user's own, so its id is the
 * session's and no request parameter names it.
 */
export const lobbySocket = (cookie: SessionCookie, appOrigin: string) =>
	socketUpgrade({
		name: "http.lobbySocket",
		cookie,
		appOrigin,
		unavailable: "UserUnavailable",
		forward: (userId, request) => UserNs.use((users) => users.fetch(userId, request)),
	})()
