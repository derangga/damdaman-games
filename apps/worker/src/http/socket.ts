import { RoomId } from "@damdaman/protocol"
import { Effect, Predicate, Schedule, Schema } from "effect"
import * as Headers from "effect/http/Headers"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { RoomNs } from "../services/room-ns.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"

export class BadOrigin extends Schema.TaggedError<BadOrigin>()("BadOrigin", {
	origin: Schema.String,
}) {}

class BadRoomId extends Schema.TaggedError<BadRoomId>()("BadRoomId", {}) {}

const RoomQuery = Schema.Struct({ id: RoomId })

const failed = (status: number, error: string) =>
	HttpServerResponse.jsonUnsafe({ error }, { status })

const onlyD1 = Predicate.isTagged("D1Failed")

/** `APP_ORIGIN` is a comma-separated list. A request with no Origin header is refused too: browsers always send one. */
const checkOrigin = (allowed: string, origin: string | undefined) =>
	allowed.split(",").some((one) => one.trim() === origin)
		? Effect.void
		: Effect.fail(new BadOrigin({ origin: origin ?? "" }))

/**
 * GET /ws/room?id=: the room socket's upgrade. The Room trusts `x-user-id`, so the Worker sets it from the
 * session and replaces any value the client sent.
 */
export const roomSocket = (cookie: SessionCookie, appOrigin: string) =>
	Effect.fn("http.roomSocket")(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			const userId = yield* authenticate(cookie)
			// A bad cookie and a bad id are both schema errors, so the id's gets its own tag to tell them apart.
			const { id } = yield* HttpServerRequest.schemaSearchParams(RoomQuery).pipe(
				Effect.mapError(() => new BadRoomId()),
			)
			const rooms = yield* RoomNs
			// "Error policy": an RPC call is retried twice with 100 ms between tries. Only the call, not the session lookup.
			return yield* rooms
				.fetch(id, request.modify({ headers: Headers.set(request.headers, "x-user-id", userId) }))
				.pipe(Effect.retry({ times: 2, schedule: Schedule.spaced("100 millis") }))
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.succeed(failed(403, "BadOrigin")),
					SchemaError: () => Effect.succeed(failed(401, "NotSignedIn")),
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					BadRoomId: () => Effect.succeed(failed(400, "BadRoomId")),
					D1Failed: () => Effect.succeed(failed(503, "D1Failed")),
					RpcFailed: () => Effect.succeed(failed(502, "RoomUnavailable")),
				}),
			),
	)
