import type {
	Api,
	InviteClosedReason,
	InviteId,
	InviteIn,
	PlayerCard,
	RoomId,
	UserId,
} from "@damdaman/protocol"
import { Context } from "effect"
import type { Effect } from "effect"
import type * as HttpServerRequest from "effect/http/HttpServerRequest"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"
import type { Busy, InviteClosed } from "../domain/invite.ts"
import type { MmKey } from "../domain/matchmaker-key.ts"
import type { InMatch, StatusConflict } from "../domain/user-status.ts"
import type { Profile } from "./profiles.ts"
import type { RpcFailed } from "./room-ns.ts"

/** Every call is safe to receive twice. */
export class UserNs extends Context.Service<
	UserNs,
	{
		readonly fetch: (
			userId: UserId,
			request: HttpServerRequest.HttpServerRequest,
		) => Effect.Effect<HttpServerResponse.HttpServerResponse, RpcFailed>
		readonly claim: (
			userId: UserId,
			roomId: RoomId,
			key: MmKey,
		) => Effect.Effect<PlayerCard, RpcFailed | StatusConflict>
		readonly unclaim: (userId: UserId, roomId: RoomId) => Effect.Effect<void, RpcFailed>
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
		readonly setProfile: (userId: UserId, profile: Profile) => Effect.Effect<void, RpcFailed>
		readonly deliverInvite: (
			userId: UserId,
			invite: InviteIn,
		) => Effect.Effect<void, RpcFailed | Busy>
		readonly acceptInvite: (
			userId: UserId,
			inviteId: InviteId,
			inviteeId: UserId,
		) => Effect.Effect<
			{ readonly roomId: RoomId; readonly opponent: PlayerCard },
			RpcFailed | InviteClosed
		>
		readonly declineInvite: (
			userId: UserId,
			inviteId: InviteId,
			inviteeId: UserId,
			reason: InviteClosedReason,
		) => Effect.Effect<void, RpcFailed>
		readonly closeInvite: (
			userId: UserId,
			inviteId: InviteId,
			reason: InviteClosedReason,
		) => Effect.Effect<void, RpcFailed>
		readonly friendsChanged: (userId: UserId) => Effect.Effect<void, RpcFailed>
		readonly presence: (userId: UserId) => Effect.Effect<Api.PresenceInfo, RpcFailed>
		readonly checkClosable: (userId: UserId) => Effect.Effect<void, RpcFailed | InMatch>
		readonly closeAccount: (userId: UserId) => Effect.Effect<void, RpcFailed | InMatch>
	}
>()("UserNs") {}
