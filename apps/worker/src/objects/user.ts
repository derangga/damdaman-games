import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import { UserId } from "@damdaman/protocol"
import type {
	Api,
	InviteClosedReason,
	InviteId,
	InviteIn,
	PlayerCard,
	RoomId,
} from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Database } from "../database.ts"
import { layerUser, UserMethods } from "../domain/user.ts"
import { Busy, InvalidTarget, InviteClosed, InviteTaken } from "../domain/invite.ts"
import type { MmKey } from "../domain/matchmaker-key.ts"
import { InMatch, StatusConflict } from "../domain/user-status.ts"
import { matchmakerBinding, matchmakerNs, roomNs, userBinding, userNs } from "../namespaces.ts"
import { layerAlarm } from "../services/alarm.ts"
import { layerD1 } from "../services/db-d1.ts"
import { MatchmakerNs } from "../services/matchmaker-ns.ts"
import { layerDb } from "../services/profiles.ts"
import {
	INVITE_LIMIT,
	INVITE_NAMESPACE_ID,
	layerInviteLimit,
	limitOf,
} from "../services/rate-limit.ts"
import type { Profile } from "../services/profiles.ts"
import { RoomNs, RpcFailed } from "../services/room-ns.ts"
import { layerDurableObject } from "../services/sockets-do.ts"
import { UserNs } from "../services/user-ns.ts"
import { kvOfStorage, layerKv } from "../services/user-storage.ts"
import { Room } from "./room.ts"

/** What a caller of the User object sees: the RPC methods. The socket handlers are called by the runtime. */
export interface UserRpc {
	readonly claim: (roomId: RoomId, key: MmKey) => Effect.Effect<PlayerCard, StatusConflict>
	readonly unclaim: (roomId: RoomId) => Effect.Effect<void>
	readonly notifyMatch: (roomId: RoomId, opponent: PlayerCard) => Effect.Effect<void>
	readonly moveRoom: (oldId: RoomId, newId: RoomId) => Effect.Effect<void>
	readonly release: (roomId: RoomId) => Effect.Effect<void>
	readonly setProfile: (profile: Profile) => Effect.Effect<void>
	readonly openInvite: (
		inviteId: InviteId,
		opener: PlayerCard,
	) => Effect.Effect<void, InviteClosed | InvalidTarget | InviteTaken | RpcFailed>
	readonly deliverInvite: (invite: InviteIn) => Effect.Effect<void, Busy>
	readonly acceptInvite: (
		inviteId: InviteId,
		inviteeId: UserId,
	) => Effect.Effect<
		{ readonly roomId: RoomId; readonly opponent: PlayerCard },
		InviteClosed | RpcFailed
	>
	readonly declineInvite: (
		inviteId: InviteId,
		inviteeId: UserId,
		reason: InviteClosedReason,
	) => Effect.Effect<void>
	readonly closeInvite: (inviteId: InviteId, reason: InviteClosedReason) => Effect.Effect<void>
	readonly friendsChanged: () => Effect.Effect<void>
	readonly presence: () => Effect.Effect<Api.PresenceInfo>
	readonly checkClosable: () => Effect.Effect<void, InMatch>
	readonly closeAccount: () => Effect.Effect<void, InMatch | RpcFailed>
}

export class User extends Cloudflare.DurableObject<User, UserRpc>()("User", {
	errors: [StatusConflict, InviteClosed, InvalidTarget, InviteTaken, Busy, RpcFailed, InMatch],
}) {}

export default User.make(
	Effect.gen(function* () {
		const d1 = yield* Cloudflare.D1.QueryDatabase(yield* Database)
		const matchmakers = yield* matchmakerBinding
		const users = yield* userBinding
		const rooms = yield* Room
		const inviteLimit = yield* Cloudflare.Workers.RateLimit("INVITE_LIMIT", {
			namespaceId: INVITE_NAMESPACE_ID,
			simple: INVITE_LIMIT,
		})
		const state = yield* Cloudflare.DurableObjectState
		// Runs again at every wake from hibernation: everything is read from storage.
		return Effect.gen(function* () {
			const storage = state.raw.storage
			const services = Layer.mergeAll(
				layerKv(kvOfStorage(storage)),
				layerDurableObject(state.raw),
				layerAlarm(storage),
				layerInviteLimit(limitOf(inviteLimit)),
				SecureRandom.layerWebCrypto,
				Layer.succeed(MatchmakerNs, matchmakerNs(matchmakers)),
				Layer.succeed(UserNs, userNs(users)),
				Layer.succeed(RoomNs, roomNs(rooms)),
				// `raw` only reads the Worker env. Its RuntimeContext requirement is a type artifact, so the cast is safe.
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion
				layerDb.pipe(Layer.provide(layerD1(d1.raw as Effect.Effect<D1Database>))),
			)
			// The Worker addresses the User by name, and the name is the user id.
			const userId = yield* Schema.decodeUnknownEffect(UserId)(state.raw.id.name).pipe(Effect.orDie)
			return yield* UserMethods.pipe(
				Effect.provide(layerUser({ userId }).pipe(Layer.provide(services))),
			)
		})
	}),
)
