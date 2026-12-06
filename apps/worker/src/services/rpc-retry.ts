import { Effect, Predicate, Schedule } from "effect"

/**
 * "Error policy": a call to another object that fails with `RpcFailed` is tried twice more, 100 ms apart. Other errors
 * pass. With `target`, only a failure of the call to that object is tried again: the object may relay another object's
 * `RpcFailed`, which has done its work already, and a retry would meet its result.
 */
export const retryRpc = <A, E, R>(
	effect: Effect.Effect<A, E, R>,
	options: { readonly target?: string } = {},
) =>
	effect.pipe(
		Effect.retry({
			times: 2,
			schedule: Schedule.spaced("100 millis"),
			while: (error: E) =>
				Predicate.isTagged(error, "RpcFailed") &&
				(options.target === undefined ||
					(Predicate.hasProperty(error, "target") && error.target === options.target)),
		}),
	)
