import type { DurableObjectStorage } from "@cloudflare/workers-types"
import { Context, Effect, Layer, Option } from "effect"
import { StorageFailed } from "./room-storage.ts"

/**
 * A Durable Object's one alarm. `set` moves it to a time (epoch milliseconds), or removes it for `None`. The caller
 * keeps the list of deadlines and always sets the earliest. Production runs it on `ctx.storage`; tests record the time
 * and fire the object's `alarm` by hand.
 */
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
