import type * as Cloudflare from "@alchemy.run/cloudflare"
import { Context, Effect, Layer, Schema } from "effect"

export const SIGN_IN_LIMIT = { limit: 10, period: 60 } as const

/** Generous, because every socket reconnect counts. */
export const SOCKET_LIMIT = { limit: 60, period: 60 } as const

export const INVITE_LIMIT = { limit: 5, period: 60 } as const

/** Exact match still lets a script enumerate usernames, so this is the brake. */
export const SEARCH_LIMIT = { limit: 20, period: 60 } as const

/** Each namespace id must be unique within the Cloudflare account. */
export const SIGN_IN_NAMESPACE_ID = 1001
export const SOCKET_NAMESPACE_ID = 1002
export const INVITE_NAMESPACE_ID = 1003
export const SEARCH_NAMESPACE_ID = 1004

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", {}) {}

export class RateLimiter extends Context.Service<
	RateLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("RateLimiter") {}

export type Limit = (options: {
	readonly key: string
}) => Effect.Effect<
	{ readonly success: boolean },
	{ readonly _tag: "RateLimitError"; readonly message: string }
>

/** Its own tag, because its binding has its own limit. */
export class SocketLimiter extends Context.Service<
	SocketLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("SocketLimiter") {}

export class InviteLimiter extends Context.Service<
	InviteLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("InviteLimiter") {}

export class SearchLimiter extends Context.Service<
	SearchLimiter,
	{ readonly check: (key: string) => Effect.Effect<void, RateLimited> }
>()("SearchLimiter") {}

// Fails open: a broken limiter is logged and must not block players.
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

export const layerRateLimit = (limit: Limit) =>
	Layer.succeed(RateLimiter, { check: checkAgainst("RateLimiter", limit) })

export const layerSocketLimit = (limit: Limit) =>
	Layer.succeed(SocketLimiter, { check: checkAgainst("SocketLimiter", limit) })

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

export const layerSearchLimit = (limit: Limit) =>
	Layer.succeed(SearchLimiter, { check: checkAgainst("SearchLimiter", limit) })
