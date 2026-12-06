import { HistoryCursor, HistoryFilter } from "@damdaman/protocol"
import { Effect, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { loadHistoryPage } from "../services/history.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { failed, onlyD1, unavailable } from "./respond.ts"

const HistoryQuery = Schema.Struct({
	cursor: Schema.optional(HistoryCursor),
	outcome: Schema.optional(HistoryFilter),
})

/** GET /api/history?outcome=&cursor=: "Load match history". The page is the answer as it is, so no session cookie is refreshed. */
export const history = (cookie: SessionCookie) =>
	Effect.fn("http.history")(
		function* () {
			const userId = yield* authenticate(cookie)
			const { cursor, outcome } = yield* HttpServerRequest.schemaSearchParams(HistoryQuery)
			return HttpServerResponse.jsonUnsafe(yield* loadHistoryPage(userId, { cursor, outcome }))
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					SchemaError: () => Effect.succeed(failed(400, "BadQuery")),
					D1Failed: unavailable(503, "D1Failed"),
				}),
			),
	)
