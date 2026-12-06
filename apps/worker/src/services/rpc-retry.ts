import { Effect, Predicate, Schedule } from "effect"

/** "Error policy": a call to another object that fails with `RpcFailed` is tried twice more, 100 ms apart. Other errors pass. */
export const retryRpc = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	effect.pipe(
		Effect.retry({
			times: 2,
			schedule: Schedule.spaced("100 millis"),
			while: (error: E) => Predicate.isTagged(error, "RpcFailed"),
		}),
	)
