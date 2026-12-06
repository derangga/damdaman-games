import { HistoryPage } from "@damdaman/protocol"
import { Option, Schema } from "effect"

export type HistoryResult =
	| { readonly kind: "page"; readonly page: HistoryPage }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

// Decodes the body's text, so a body that is not JSON is a failed decode and not a thrown error.
const decodePage = Schema.decodeUnknownOption(Schema.fromJsonString(HistoryPage))

/** GET /api/history. `cursor` is the previous page's `nextCursor`, or null for the first page. A network error or an unexpected answer is `unavailable`. */
export const fetchHistory = async (cursor: string | null): Promise<HistoryResult> => {
	try {
		const response = await fetch(
			cursor === null ? "/api/history" : `/api/history?cursor=${encodeURIComponent(cursor)}`,
		)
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
