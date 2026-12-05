import type { RoomId } from "@damdaman/protocol"
import { Context, type Effect, Schema } from "effect"
import type * as HttpServerRequest from "effect/http/HttpServerRequest"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"

/** A call to a Durable Object failed: the platform raised an error, or the object did not answer. */
export class RpcFailed extends Schema.TaggedError<RpcFailed>()("RpcFailed", {
	roomId: Schema.String,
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
	}
>()("RoomNs") {}
