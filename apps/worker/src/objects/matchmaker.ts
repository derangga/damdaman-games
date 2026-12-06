import * as Cloudflare from "@alchemy.run/cloudflare"
import type { UserId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { layerMatchmaker, MatchmakerMethods } from "../domain/matchmaker.ts"
import { MmKey } from "../domain/matchmaker-key.ts"
import { roomNs, userNs } from "../namespaces.ts"
import { layerQueueKv } from "../services/queue-storage.ts"
import { RoomNs } from "../services/room-ns.ts"
import { UserNs } from "../services/user-ns.ts"
import { kvOfStorage } from "../services/user-storage.ts"
import { Room } from "./room.ts"
import { User } from "./user.ts"

/** What a caller of the Matchmaker sees: the RPC methods. */
export interface MatchmakerRpc {
	readonly join: (userId: UserId) => Effect.Effect<void>
	readonly leave: (userId: UserId) => Effect.Effect<void>
}

export class Matchmaker extends Cloudflare.DurableObject<Matchmaker, MatchmakerRpc>()(
	"Matchmaker",
) {}

export default Matchmaker.make(
	Effect.gen(function* () {
		const users = yield* User
		const rooms = yield* Room
		const state = yield* Cloudflare.DurableObjectState
		// Runs again whenever the object is rebuilt: the waiting list is read from storage.
		return Effect.gen(function* () {
			const storage = state.raw.storage
			const services = Layer.mergeAll(
				layerQueueKv(kvOfStorage(storage)),
				Layer.succeed(UserNs, userNs(users)),
				Layer.succeed(RoomNs, roomNs(rooms)),
				SecureRandom.layerWebCrypto,
			)
			// The User object addresses the Matchmaker by key, `mm:{mode}:{preset}`.
			const key = yield* Schema.decodeUnknownEffect(MmKey)(state.raw.id.name).pipe(Effect.orDie)
			return yield* MatchmakerMethods.pipe(
				Effect.provide(layerMatchmaker({ key }).pipe(Layer.provide(services))),
			)
		})
	}),
)
