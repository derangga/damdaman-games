import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import { UserId } from "@damdaman/protocol"
import type { PlayerCard, RoomId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { Database } from "../database.ts"
import { layerUser, UserMethods } from "../domain/user.ts"
import type { MmKey } from "../domain/matchmaker-key.ts"
import { StatusConflict } from "../domain/user-status.ts"
import { matchmakerBinding, matchmakerNs } from "../namespaces.ts"
import { layerD1 } from "../services/db-d1.ts"
import { MatchmakerNs } from "../services/matchmaker-ns.ts"
import { layerDb } from "../services/profiles.ts"
import type { Profile } from "../services/profiles.ts"
import { layerDurableObject } from "../services/sockets-do.ts"
import { kvOfStorage, layerKv } from "../services/user-storage.ts"

/** What a caller of the User object sees: the RPC methods. The socket handlers are called by the runtime. */
export interface UserRpc {
	readonly claim: (roomId: RoomId, key: MmKey) => Effect.Effect<PlayerCard, StatusConflict>
	readonly unclaim: (roomId: RoomId) => Effect.Effect<void>
	readonly notifyMatch: (roomId: RoomId, opponent: PlayerCard) => Effect.Effect<void>
	readonly moveRoom: (oldId: RoomId, newId: RoomId) => Effect.Effect<void>
	readonly release: (roomId: RoomId) => Effect.Effect<void>
	readonly setProfile: (profile: Profile) => Effect.Effect<void>
}

export class User extends Cloudflare.DurableObject<User, UserRpc>()("User", {
	errors: [StatusConflict],
}) {}

export default User.make(
	Effect.gen(function* () {
		const d1 = yield* Cloudflare.D1.QueryDatabase(yield* Database)
		const matchmakers = yield* matchmakerBinding
		const state = yield* Cloudflare.DurableObjectState
		// Runs again at every wake from hibernation: everything is read from storage.
		return Effect.gen(function* () {
			const storage = state.raw.storage
			const services = Layer.mergeAll(
				layerKv(kvOfStorage(storage)),
				layerDurableObject(state.raw),
				Layer.succeed(MatchmakerNs, matchmakerNs(matchmakers)),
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
