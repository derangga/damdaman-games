import { HistoryPage } from "@damdaman/protocol"
import type { HistoryFilter } from "@damdaman/protocol"
import { Option, Schema } from "effect"

export type HistoryResult =
	| { readonly kind: "page"; readonly page: HistoryPage }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

// Decodes the body's text, so a body that is not JSON is a failed decode and not a thrown error.
const decodePage = Schema.decodeUnknownOption(Schema.fromJsonString(HistoryPage))

/** GET /api/history. `cursor` is the previous page's `nextCursor`, or null for the first page. `outcome` null is all matches. A network error or an unexpected answer is `unavailable`. */
export const fetchHistory = async (
	cursor: string | null,
	outcome: HistoryFilter | null = null,
): Promise<HistoryResult> => {
	const query = new URLSearchParams()
	if (outcome !== null) {
		query.set("outcome", outcome)
	}
	if (cursor !== null) {
		query.set("cursor", cursor)
	}
	const search = query.toString()
	try {
		const response = await fetch(search === "" ? "/api/history" : `/api/history?${search}`)
		if (response.status === 401) {
			return { kind: "signedOut" }
		}
		if (!response.ok) {
			return { kind: "unavailable" }
		}
		return Option.match(decodePage(await response.text()), {
			onNone: (): HistoryResult => ({ kind: "unavailable" }),
			onSome: (page): HistoryResult => ({ kind: "page", page }),
		})
	} catch {
		return { kind: "unavailable" }
	}
}
