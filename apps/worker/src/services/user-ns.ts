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
import type { Busy, InvalidTarget, InviteClosed, InviteTaken } from "../domain/invite.ts"
import type { MmKey } from "../domain/matchmaker-key.ts"
import type { InMatch, StatusConflict } from "../domain/user-status.ts"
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
		/**
		 * The inviter `userId`'s object takes `opener` as the invitee of the invite link, and delivers the invite. The Worker calls it.
		 * `InviteClosed`: the invite is not open (`busy` when the opener could not take it). `InvalidTarget`: the opener is the
		 * inviter. `InviteTaken`: someone else opened the link.
		 */
		readonly openInvite: (
			userId: UserId,
			inviteId: InviteId,
			opener: PlayerCard,
		) => Effect.Effect<void, RpcFailed | InviteClosed | InvalidTarget | InviteTaken>
		/** The invitee `userId` keeps the invite and goes `invited`. `Busy` when the user is not `idle` or `invited`. */
		readonly deliverInvite: (
			userId: UserId,
			invite: InviteIn,
		) => Effect.Effect<void, RpcFailed | Busy>
		/**
		 * The inviter `userId`'s object accepts for the invitee `inviteeId` and starts the room. The answer is the room and the
		 * inviter's own card. `InviteClosed`: the invite closed first.
		 */
		readonly acceptInvite: (
			userId: UserId,
			inviteId: InviteId,
			inviteeId: UserId,
		) => Effect.Effect<
			{ readonly roomId: RoomId; readonly opponent: PlayerCard },
			RpcFailed | InviteClosed
		>
		/** The inviter `userId`'s object closes the invite if `inviteeId` is its invitee and it is pending. Does nothing otherwise. */
		readonly declineInvite: (
			userId: UserId,
			inviteId: InviteId,
			inviteeId: UserId,
			reason: InviteClosedReason,
		) => Effect.Effect<void, RpcFailed>
		/** The invitee `userId` drops its copy of the invite, which the inviter closed. */
		readonly closeInvite: (
			userId: UserId,
			inviteId: InviteId,
			reason: InviteClosedReason,
		) => Effect.Effect<void, RpcFailed>
		/** The user's friend list or a request changed: every lobby socket gets `friends:changed`. No storage, safe to receive twice. */
		readonly friendsChanged: (userId: UserId) => Effect.Effect<void, RpcFailed>
		/** "Friends and presence": the user's presence and whether they can take an invite now. Read-only, safe to receive twice. */
		readonly presence: (userId: UserId) => Effect.Effect<Api.PresenceInfo, RpcFailed>
		/** `InMatch` when the user is `in_match` or `accepting`. Changes nothing. The Worker asks before it deletes the sessions. */
		readonly checkClosable: (userId: UserId) => Effect.Effect<void, RpcFailed | InMatch>
		/**
		 * Account deletion: checks again like `checkClosable`, then leaves the queue, closes or declines every invite,
		 * closes every lobby socket, removes the alarm and empties the object's storage. Safe to receive twice.
		 */
		readonly closeAccount: (userId: UserId) => Effect.Effect<void, RpcFailed | InMatch>
	}
>()("UserNs") {}
