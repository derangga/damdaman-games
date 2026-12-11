import type { DurableObjectStorage } from "@cloudflare/workers-types"
import { Context, Effect, Layer, Option } from "effect"
import { StorageFailed } from "./room-storage.ts"

/** A Durable Object has only one alarm, so the caller always sets its earliest deadline. */
export class Alarm extends Context.Service<
	Alarm,
	{ readonly set: (at: Option.Option<number>) => Effect.Effect<void, StorageFailed> }
>()("Alarm") {}

export const layerAlarm = (storage: Pick<DurableObjectStorage, "setAlarm" | "deleteAlarm">) =>
	Layer.succeed(Alarm, {
		set: (at) =>
			Effect.tryPromise({
				try: () => (Option.isSome(at) ? storage.setAlarm(at.value) : storage.deleteAlarm()),
				catch: (error) => new StorageFailed({ message: String(error) }),
			}),
	})
