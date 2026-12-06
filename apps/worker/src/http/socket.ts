import { RoomId } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Effect, Schedule, Schema } from "effect"
import * as Headers from "effect/http/Headers"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { RoomNs } from "../services/room-ns.ts"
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
const checkOrigin = (allowed: string, origin: string | undefined) =>
	allowed.split(",").some((one) => one.trim() === origin)
		? Effect.void
		: Effect.fail(new BadOrigin({ origin: origin ?? "" }))

/**
 * GET /ws/room?id=: the room socket's upgrade. The Room trusts `x-user-id`, so the Worker sets it from the
 * session and replaces any value the client sent. The session cookie is dropped: the Room never needs the token.
 */
export const roomSocket = (cookie: SessionCookie, appOrigin: string) =>
	Effect.fn("http.roomSocket")(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			const userId = yield* authenticate(cookie)
			const { id } = yield* HttpServerRequest.schemaSearchParams(RoomQuery).pipe(
				Effect.mapError(() => new BadRoomId()),
			)
			const rooms = yield* RoomNs
			// "Error policy": an RPC call is retried twice with 100 ms between tries. Only the call, not the session lookup.
			return yield* rooms
				.fetch(id, forwarded(request, userId))
				.pipe(Effect.retry({ times: 2, schedule: Schedule.spaced("100 millis") }))
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.succeed(failed(403, "BadOrigin")),
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					BadRoomId: () => Effect.succeed(failed(400, "BadRoomId")),
					D1Failed: unavailable(503, "D1Failed"),
					RpcFailed: unavailable(502, "RoomUnavailable"),
				}),
			),
	)
