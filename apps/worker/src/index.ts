import * as Cloudflare from "@alchemy.run/cloudflare"
import type { D1Database } from "@cloudflare/workers-types"
import * as Effect from "effect/Effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import * as Layer from "effect/Layer"
import { AppConfig } from "./config.ts"
import { Database } from "./database.ts"
import { makeRoutes } from "./http/routes.ts"
import RoomLive, { Room } from "./objects/room.ts"
import { layerD1 } from "./services/db-d1.ts"

export default class Worker extends Cloudflare.Worker<Worker>()(
	"Worker",
	{
		main: import.meta.url,
		compatibility: { date: "2026-11-17" },
		dev: { port: 1337, strictPort: true },
	},
	Effect.gen(function* () {
		const config = yield* AppConfig
		const d1 = yield* Cloudflare.D1.QueryDatabase(yield* Database)
		yield* Room
		const routes = makeRoutes(config).pipe(
			HttpRouter.provideRequest(
				Layer.mergeAll(
					// `raw` only reads the Worker env. Its RuntimeContext requirement is a type artifact, so the cast is safe.
					layerD1(d1.raw as Effect.Effect<D1Database>),
					SecureRandom.layerWebCrypto,
					Digest.layerWebCrypto,
				),
			),
		)
		return { fetch: yield* HttpRouter.toHttpEffect(routes) }
	}).pipe(Effect.provide(Layer.mergeAll(RoomLive, Cloudflare.D1.QueryDatabaseBinding))),
) {}
