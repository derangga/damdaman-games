import type { PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { Context } from "effect"
import type { Effect } from "effect"
import type * as HttpServerRequest from "effect/http/HttpServerRequest"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"
import type { MmKey } from "../domain/matchmaker-key.ts"
import type { StatusConflict } from "../domain/user-status.ts"
import type { Profile } from "./profiles.ts"
import type { RpcFailed } from "./room-ns.ts"

/**
 * The User namespace, as the Worker and the other objects use it: a call to the User object with this id.
 * Every call is safe to receive twice ("Calls between objects"). Tests swap in a fake.
 */
export class UserNs extends Context.Service<
	UserNs,
	{
		/** The lobby socket's upgrade. */
		readonly fetch: (
			userId: UserId,
			request: HttpServerRequest.HttpServerRequest,
		) => Effect.Effect<HttpServerResponse.HttpServerResponse, RpcFailed>
		/**
		 * `queued` to `in_match`, answering with the user's own card for the opponent. `StatusConflict` when the user is not
		 * queued on the Matchmaker `key`.
		 */
		readonly claim: (
			userId: UserId,
			roomId: RoomId,
			key: MmKey,
		) => Effect.Effect<PlayerCard, RpcFailed | StatusConflict>
		/** `in_match` in that room back to `queued`: the Matchmaker claimed the user, and the opponent's claim failed. */
		readonly unclaim: (userId: UserId, roomId: RoomId) => Effect.Effect<void, RpcFailed>
		/** Saves the match and sends `match:found` to every tab of a user who is in that match. `opponent` is the other player's card. */
		readonly notifyMatch: (
			userId: UserId,
			roomId: RoomId,
			opponent: PlayerCard,
		) => Effect.Effect<void, RpcFailed>
		readonly moveRoom: (
			userId: UserId,
			oldId: RoomId,
			newId: RoomId,
		) => Effect.Effect<void, RpcFailed>
		readonly release: (userId: UserId, roomId: RoomId) => Effect.Effect<void, RpcFailed>
		/** The profile the sign-in copies from D1. */
		readonly setProfile: (userId: UserId, profile: Profile) => Effect.Effect<void, RpcFailed>
	}
>()("UserNs") {}
