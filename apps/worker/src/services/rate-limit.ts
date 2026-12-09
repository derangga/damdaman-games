import type * as Cloudflare from "@alchemy.run/cloudflare"
import { Context, Effect, Layer, Schema } from "effect"

/** "Rate limits": 10 sign-in requests, start and callback together, for each client address in `period` seconds. */
export const SIGN_IN_LIMIT = { limit: 10, period: 60 } as const

/** "Rate limits": 60 socket upgrades, lobby and room together, for each user in `period` seconds. A reconnect counts, so this is generous. */
export const SOCKET_LIMIT = { limit: 60, period: 60 } as const

/** "Rate limits": 5 `invite:send` messages for each user in `period` seconds. */
export const INVITE_LIMIT = { limit: 5, period: 60 } as const

/** "Rate limits": 20 username searches for each user in `period` seconds. Exact match still lets a script enumerate names, so this is the brake. */
export const SEARCH_LIMIT = { limit: 20, period: 60 } as const

/** The bindings' namespace ids. Each must be unique within the Cloudflare account. */
export const SIGN_IN_NAMESPACE_ID = 1001
export const SOCKET_NAMESPACE_ID = 1002
export const INVITE_NAMESPACE_ID = 1003
export const SEARCH_NAMESPACE_ID = 1004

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

/** The same service for the socket upgrades, keyed by user id. It has its own tag because its binding has its own limit. */
export class SocketLimiter extends Context.Service<
	SocketLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("SocketLimiter") {}

/** The same service for `invite:send`, keyed by user id. The User object runs it. */
export class InviteLimiter extends Context.Service<
	InviteLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("InviteLimiter") {}

/** The same service for `GET /api/users/search`, keyed by user id. */
export class SearchLimiter extends Context.Service<
	SearchLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("SearchLimiter") {}

/**
 * "Rate limits": a binding that fails is logged and lets the request through, because a broken limiter must not
 * block players. Only an over-the-limit key is `RateLimited`.
 */
const checkAgainst = (name: string, limit: Limit) =>
	Effect.fn(`${name}.check`)(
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
	)

/** The sign-in limiter, keyed by client address. */
export const layerRateLimit = (limit: Limit) =>
	Layer.succeed(RateLimiter, { check: checkAgainst("RateLimiter", limit) })

/** The socket upgrade limiter, keyed by user id. */
export const layerSocketLimit = (limit: Limit) =>
	Layer.succeed(SocketLimiter, { check: checkAgainst("SocketLimiter", limit) })

/** The `invite:send` limiter, keyed by user id. */
export const layerInviteLimit = (limit: Limit) =>
	Layer.succeed(InviteLimiter, { check: checkAgainst("InviteLimiter", limit) })

/**
 * A Rate Limit binding's client as a `Limit`. `limit` only reads the Worker env. Its RuntimeContext requirement is a
 * type artifact, so the cast is safe.
 */
export const limitOf =
	(client: Cloudflare.Workers.RateLimitClient): Limit =>
	(options) => {
		const counted = client.limit(options)
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion
		return counted as Effect.Effect<Effect.Success<typeof counted>, Effect.Error<typeof counted>>
	}

/** The user search limiter, keyed by user id. */
export const layerSearchLimit = (limit: Limit) =>
	Layer.succeed(SearchLimiter, { check: checkAgainst("SearchLimiter", limit) })
