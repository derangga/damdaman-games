import { Api } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { searchUser } from "../domain/auth.ts"
import { SearchLimiter } from "../services/rate-limit.ts"
import { onlyD1, unavailableAs } from "./respond.ts"

/**
 * GET /api/users/search?username=: "Search a user". The limit counts first, for each user, so a query that is not a
 * username counts too. Then `searchUser` answers the card or null. Over the limit is `RateLimited` 429.
 */
const search = Effect.fn("http.searchUser")(
	function* (query: { readonly username: string }) {
		const { userId } = yield* Api.CurrentSession
		yield* (yield* SearchLimiter).check(userId)
		return yield* searchUser(userId, query.username)
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: onlyD1 }),
			Effect.catchTags({
				RateLimited: () => Effect.fail(new Api.RateLimited()),
				D1Failed: unavailableAs("D1Failed", Api.D1Failed),
			}),
		),
)

/** The `users` group of `Api.DamdamanApi`. */
export const usersGroup = HttpApiBuilder.group(Api.DamdamanApi, "users", (handlers) =>
	handlers.handle("search", ({ query }) => search(query)),
)
