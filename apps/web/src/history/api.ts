import type { HistoryCursor, HistoryFilter, HistoryPage } from "@damdaman/protocol"
import { Effect } from "effect"
import { runApi } from "../net/api"

export type HistoryResult =
	| { readonly kind: "page"; readonly page: HistoryPage }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

const unavailable = (): Effect.Effect<HistoryResult> => Effect.succeed({ kind: "unavailable" })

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
