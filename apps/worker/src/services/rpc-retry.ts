import { Effect, Predicate, Schedule } from "effect"

// With `target`, only a failed call to that object is retried: the object may relay another object's `RpcFailed`,
// which has already done its work, and a retry would meet its result.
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
