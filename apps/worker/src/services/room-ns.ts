import { RoomId, UserId } from "@damdaman/protocol"
import type { MatchSetup, Seat } from "@damdaman/protocol"
import { Context, Schema } from "effect"
import { MmKey } from "../domain/matchmaker-key.ts"
import type { Effect } from "effect"
import type * as HttpServerRequest from "effect/http/HttpServerRequest"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"
import type { Seats } from "./room-storage.ts"

export class RpcFailed extends Schema.TaggedError<RpcFailed>()("RpcFailed", {
	target: Schema.Union([RoomId, UserId, MmKey]),
	message: Schema.String,
}) {}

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
