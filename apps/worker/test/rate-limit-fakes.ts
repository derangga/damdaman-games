import * as Cloudflare from "@alchemy.run/cloudflare"
import { Effect } from "effect"
import { layerRateLimit } from "../src/services/rate-limit.ts"
import type { Limit } from "../src/services/rate-limit.ts"

/**
 * The rate limiter on a fake binding that allows `allow` calls for each key, then refuses. `fail` makes the binding
 * itself fail. `keys` is every key the routes counted.
 */
export const fakeRateLimiter = (options: { allow?: number; fail?: boolean } = {}) => {
	const keys: Array<string> = []
	const limit: Limit = ({ key }) => {
		keys.push(key)
		return options.fail === true
			? Effect.fail(
					new Cloudflare.Workers.RateLimitError({ message: "binding down", cause: "test" }),
				)
			: Effect.succeed({
					success: keys.filter((one) => one === key).length <= (options.allow ?? Infinity),
				})
	}
	return { keys, layer: layerRateLimit(limit) }
}
