import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import { RoomId } from "@damdaman/protocol"
import type { MatchSetup, Seat } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { AppConfig } from "../config.ts"
import { Database } from "../database.ts"
import { InitConflict, layerRoom, RoomMethods } from "../domain/room.ts"
import { layerAlarm } from "../services/alarm.ts"
import { layerD1 } from "../services/db-d1.ts"
import { layerDb } from "../services/profiles.ts"
import { layerSql } from "../services/room-storage.ts"
import type { Seats } from "../services/room-storage.ts"
import { layerDurableObject } from "../services/sockets-do.ts"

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
		const state = yield* Cloudflare.DurableObjectState
		// Runs again at every wake from hibernation: the tables are created if missing, the rest is read from storage.
		return Effect.gen(function* () {
			const storage = state.raw.storage
			const services = Layer.mergeAll(
				layerSql({
					exec: (sql, params = []) => storage.sql.exec(sql, ...params).toArray(),
					transaction: (run) => storage.transactionSync(run),
				}),
				layerDurableObject(state.raw),
				layerAlarm(storage),
				// `raw` only reads the Worker env. Its RuntimeContext requirement is a type artifact, so the cast is safe.
				// oxlint-disable-next-line typescript/no-unsafe-type-assertion
				layerDb.pipe(Layer.provide(layerD1(d1.raw as Effect.Effect<D1Database>))),
			)
			// The Worker addresses the Room by name, and the name is the room id.
			const roomId = yield* Schema.decodeUnknownEffect(RoomId)(state.raw.id.name).pipe(Effect.orDie)
			return yield* RoomMethods.pipe(
				Effect.provide(
					layerRoom({
						roomId,
						turnSeconds: config.turnSeconds,
						reconnectSeconds: config.reconnectSeconds,
					}).pipe(Layer.provide(services)),
				),
			)
		})
	}),
)
