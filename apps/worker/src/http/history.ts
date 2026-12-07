import { Api } from "@damdaman/protocol"
import type { HistoryCursor, HistoryFilter } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { loadHistoryPage } from "../services/history.ts"
import { onlyD1, unavailableAs } from "./respond.ts"

/** GET /api/history?outcome=&cursor=: "Load match history". The page is the answer as it is, so no session cookie is refreshed. */
const list = Effect.fn("http.history")(
	function* (query: { readonly cursor?: HistoryCursor; readonly outcome?: HistoryFilter }) {
		const { userId } = yield* Api.CurrentSession
		return yield* loadHistoryPage(userId, query)
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: onlyD1 }),
			Effect.catchTag("D1Failed", unavailableAs("D1Failed", Api.D1Failed)),
		),
)

/** The `history` group of `Api.DamdamanApi`. */
export const historyGroup = HttpApiBuilder.group(Api.DamdamanApi, "history", (handlers) =>
	handlers.handle("list", ({ query }) => list(query)),
)
