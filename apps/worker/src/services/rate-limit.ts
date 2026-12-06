import { Context, Effect, Layer, Schema } from "effect"

/** "Rate limits": 10 sign-in requests, start and callback together, for each client address in `period` seconds. */
export const SIGN_IN_LIMIT = { limit: 10, period: 60 } as const

/** The binding's namespace id. It must be unique within the Cloudflare account. */
export const SIGN_IN_NAMESPACE_ID = 1001

/** The key has used up its allowance for the current period. */
export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {}) {}

/**
 * Counts a request against a key. Production runs it on the Cloudflare Rate Limit binding (`layerRateLimit`);
 * tests run it on a fake `limit`.
 */
export class RateLimiter extends Context.Service<
	RateLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("RateLimiter") {}

/** What `layerRateLimit` needs from the binding: Alchemy's `RateLimitClient.limit`, with a key. */
export type Limit = (options: {
	readonly key: string
}) => Effect.Effect<
	{ readonly success: boolean },
	{ readonly _tag: "RateLimitError"; readonly message: string }
>

/**
 * "Rate limits": a binding that fails is logged and lets the request through, because a broken limiter must not
 * block sign-in. Only an over-the-limit key is `RateLimited`.
 */
export const layerRateLimit = (limit: Limit) =>
	Layer.succeed(RateLimiter, {
		check: Effect.fn("RateLimiter.check")(
			function* (key: string) {
				const { success } = yield* limit({ key })
				if (!success) {
					return yield* new RateLimited()
				}
			},
			(effect) =>
				effect.pipe(
					Effect.catchTag("RateLimitError", (error) => Effect.logError("RateLimitError", error)),
				),
		),
	})
