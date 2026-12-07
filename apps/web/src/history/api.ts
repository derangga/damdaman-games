import type { HistoryCursor, HistoryFilter, HistoryPage } from "@damdaman/protocol"
import { Effect } from "effect"
import { runApi } from "../net/api"

export type HistoryResult =
	| { readonly kind: "page"; readonly page: HistoryPage }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

const unavailable = (): Effect.Effect<HistoryResult> => Effect.succeed({ kind: "unavailable" })

/** GET /api/history. `cursor` is the previous page's `nextCursor`, or null for the first page. `outcome` null is all matches. A 401 is `signedOut`, any other failure is `unavailable`. */
export const fetchHistory = (
	cursor: HistoryCursor | null,
	outcome: HistoryFilter | null = null,
): Promise<HistoryResult> =>
	runApi((client) =>
		client.history
			.list({ query: { cursor: cursor ?? undefined, outcome: outcome ?? undefined } })
			.pipe(
				Effect.map((page): HistoryResult => ({ kind: "page", page })),
				Effect.catchTags({
					NotSignedIn: () => Effect.succeed<HistoryResult>({ kind: "signedOut" }),
					D1Failed: unavailable,
					HttpClientError: unavailable,
					SchemaError: unavailable,
				}),
			),
	)
