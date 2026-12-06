import { InviteClosedBody } from "@damdaman/protocol"
import type { InviteClosedReason } from "@damdaman/protocol"
import { Option, Schema } from "effect"
import type { InviteLink } from "./link"

export type OpenResult =
	| { readonly kind: "delivered" }
	| { readonly kind: "closed"; readonly reason: InviteClosedReason }
	| { readonly kind: "taken" }
	| { readonly kind: "self" }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

const unavailable: OpenResult = { kind: "unavailable" }

// Decodes the body's text, so a body that is not JSON is a failed decode and not a thrown error.
const decodeClosed = Schema.decodeUnknownOption(Schema.fromJsonString(InviteClosedBody))

/** POST /api/invites/open. A network error or an unexpected answer is `unavailable`. */
export const openInvite = async (link: InviteLink): Promise<OpenResult> => {
	try {
		const response = await fetch("/api/invites/open", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(link),
		})
		switch (response.status) {
			case 204:
				return { kind: "delivered" }
			case 404:
				return Option.match(decodeClosed(await response.text()), {
					onNone: () => unavailable,
					onSome: ({ reason }): OpenResult => ({ kind: "closed", reason }),
				})
			case 409:
				return { kind: "taken" }
			case 400:
				return { kind: "self" }
			case 401:
				return { kind: "signedOut" }
			default:
				return unavailable
		}
	} catch {
		return unavailable
	}
}
