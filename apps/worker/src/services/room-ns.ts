import { RoomId, UserId } from "@damdaman/protocol"
import type { MatchSetup, Seat } from "@damdaman/protocol"
import { Context, Schema } from "effect"
import type { Effect } from "effect"
import type * as HttpServerRequest from "effect/http/HttpServerRequest"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"
import type { Seats } from "./room-storage.ts"

/** A call to a Durable Object failed: the platform raised an error, or the object did not answer. `target` is the room or user called. */
export class RpcFailed extends Schema.TaggedError<RpcFailed>()("RpcFailed", {
	target: Schema.Union([RoomId, UserId]),
	message: Schema.String,
}) {}

/** The Room namespace, as the Worker uses it: forward a request to the Room with this id. Tests swap in a fake. */
export class RoomNs extends Context.Service<
	RoomNs,
	{
		readonly fetch: (
			roomId: RoomId,
			request: HttpServerRequest.HttpServerRequest,
		) => Effect.Effect<HttpServerResponse.HttpServerResponse, RpcFailed>
		/** Sets up a fresh room. `InitConflict` cannot happen for a new id, so the live service dies on it. */
		readonly init: (
			roomId: RoomId,
			setup: MatchSetup,
			seats: Seats,
			firstSeat: Seat,
		) => Effect.Effect<void, RpcFailed>
	}
>()("RoomNs") {}
