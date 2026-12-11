import { Api } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { searchUser } from "../domain/auth.ts"
import { SearchLimiter } from "../services/rate-limit.ts"
import { onlyD1, unavailableAs } from "./respond.ts"

/** The limit counts before the search, so a query that is not a username counts too. */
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

export const usersGroup = HttpApiBuilder.group(Api.DamdamanApi, "users", (handlers) =>
	handlers.handle("search", ({ query }) => search(query)),
)
