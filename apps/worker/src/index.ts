import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Effect from "effect/Effect"
import * as HttpRouter from "effect/http/HttpRouter"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Layer from "effect/Layer"
import { AppConfig } from "./config.ts"
import { Database } from "./database.ts"
import RoomLive, { Room } from "./objects/room.ts"

const routes = Layer.mergeAll(
	HttpRouter.add("GET", "/api/health", HttpServerResponse.jsonUnsafe({ ok: true })),
)

export default class Worker extends Cloudflare.Worker<Worker>()(
	"Worker",
	{
		main: import.meta.url,
		compatibility: { date: "2026-11-17" },
		dev: { port: 1337, strictPort: true },
	},
	Effect.gen(function* () {
		yield* AppConfig
		yield* Database
		yield* Room
		return { fetch: yield* HttpRouter.toHttpEffect(routes) }
	}).pipe(Effect.provide(RoomLive)),
) {}
