import { UserId } from "@damdaman/protocol"
import { Context, Effect, Layer, Option, Schema } from "effect"
import type { StorageFailed } from "./room-storage.ts"
import { kvAccess } from "./user-storage.ts"
import type { Kv } from "./user-storage.ts"

/** One entry of the waiting list. `joinedAt` is epoch milliseconds. */
export const Waiting = Schema.Struct({ userId: UserId, joinedAt: Schema.Int })
export type Waiting = typeof Waiting.Type

const WaitingList = Schema.Array(Waiting)

/**
 * The Matchmaker's key-value storage: the `waiting` key ("Matchmaker storage"), first in line first. Every method fails
 * with `StorageFailed` only, and callers let that die. Production runs it on `ctx.storage`; tests run it on a Map.
 * The Matchmaker reads, changes and writes the list in one step under its own lock.
 */
export class QueueStorage extends Context.Service<
	QueueStorage,
	{
		/** Empty for a Matchmaker that was never written. */
		readonly waiting: Effect.Effect<ReadonlyArray<Waiting>, StorageFailed>
		readonly setWaiting: (waiting: ReadonlyArray<Waiting>) => Effect.Effect<void, StorageFailed>
	}
>()("QueueStorage") {}

export const layerQueueKv = (kv: Kv) => {
	const { read, write } = kvAccess(kv)
	return Layer.succeed(QueueStorage, {
		waiting: read("waiting", WaitingList).pipe(Effect.map(Option.getOrElse(() => []))),
		setWaiting: (waiting) => write("waiting", WaitingList, waiting),
	})
}
