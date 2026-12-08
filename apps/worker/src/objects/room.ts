import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import { RoomId } from "@damdaman/protocol"
import type { MatchSetup, Seat } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { Digest } from "effect/crypto"
import { AppConfig } from "../config.ts"
import { Database } from "../database.ts"
import { InitConflict, layerRoom, RoomMethods } from "../domain/room.ts"
import { roomBinding, roomNs, userBinding, userNs } from "../namespaces.ts"
import { layerAlarm } from "../services/alarm.ts"
import { layerD1 } from "../services/db-d1.ts"
import { layerHistoryDb } from "../services/history.ts"
import { layerDb } from "../services/profiles.ts"
import { RoomNs } from "../services/room-ns.ts"
import { layerSql } from "../services/room-storage.ts"
import type { Seats } from "../services/room-storage.ts"
import { layerDurableObject } from "../services/sockets-do.ts"
import { UserNs } from "../services/user-ns.ts"

/** What a caller of the Room sees: the RPC methods. The socket handlers are called by the runtime. */
export interface RoomRpc {
	readonly init: (
		setup: MatchSetup,
		seats: Seats,
		firstSeat: Seat,
	) => Effect.Effect<void, InitConflict>
}

export class Room extends Cloudflare.DurableObject<Room, RoomRpc>()("Room", {
	errors: [InitConflict],
}) {}

export default Room.make(
	Effect.gen(function* () {
		// A bad config value is a deploy bug, so it dies.
		const config = yield* AppConfig.pipe(Effect.orDie)
		const d1 = yield* Cloudflare.D1.QueryDatabase(yield* Database)
		// The Room calls the User, and the User calls the Room: `userBinding` is how the cycle is cut.
		const users = yield* userBinding
		// The Room calls itself too, to set up the room of a rematch: another cycle, cut the same way.
		const rooms = yield* roomBinding
		const state = yield* Cloudflare.DurableObjectState
		// Runs again at every wake from hibernation: the tables are created if missing, the rest is read from storage.
		return Effect.gen(function* () {
			const storage = state.raw.storage
			// `raw` only reads the Worker env. Its RuntimeContext requirement is a type artifact, so the cast is safe.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion
			const db = layerD1(d1.raw as Effect.Effect<D1Database>)
			const services = Layer.mergeAll(
				layerSql({
					exec: (sql, params = []) => storage.sql.exec(sql, ...params).toArray(),
					transaction: (run) => storage.transactionSync(run),
					deleteAll: () => storage.deleteAll(),
				}),
				layerDurableObject(state.raw),
				layerAlarm(storage),
				layerDb.pipe(Layer.provide(db)),
				layerHistoryDb.pipe(Layer.provide(db)),
				Layer.succeed(UserNs, userNs(users)),
				Layer.succeed(RoomNs, roomNs(rooms)),
				Digest.layerWebCrypto,
			)
			// The Worker addresses the Room by name, and the name is the room id.
			const roomId = yield* Schema.decodeUnknownEffect(RoomId)(state.raw.id.name).pipe(Effect.orDie)
			return yield* RoomMethods.pipe(
				Effect.provide(
					layerRoom({
						roomId,
						bankSeconds: config.bankSeconds,
						incrementSeconds: config.incrementSeconds,
						afkCheckSeconds: config.afkCheckSeconds,
						afkAnswerSeconds: config.afkAnswerSeconds,
						reconnectSeconds: config.reconnectSeconds,
					}).pipe(Layer.provide(services)),
				),
			)
		})
	}),
)
