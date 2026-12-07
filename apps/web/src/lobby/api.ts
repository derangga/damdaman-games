import type { InviteClosedReason } from "@damdaman/protocol"
import { Effect } from "effect"
import { runApi } from "../net/api"
import type { InviteLink } from "./link"

export type OpenResult =
	| { readonly kind: "delivered" }
	| { readonly kind: "closed"; readonly reason: InviteClosedReason }
	| { readonly kind: "taken" }
	| { readonly kind: "self" }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

const unavailable = (): Effect.Effect<OpenResult> => Effect.succeed({ kind: "unavailable" })

/** POST /api/invites/open. Each answer is picked by its error tag. A malformed link (a 400 with no body) and any other failure is `unavailable`, never `self`. */
export const openInvite = (link: InviteLink): Promise<OpenResult> =>
	runApi((client) =>
		client.invites.open({ payload: link }).pipe(
			Effect.as<OpenResult>({ kind: "delivered" }),
			Effect.catchTags({
				InviteClosed: ({ reason }) => Effect.succeed<OpenResult>({ kind: "closed", reason }),
				InviteTaken: () => Effect.succeed<OpenResult>({ kind: "taken" }),
				InvalidTarget: () => Effect.succeed<OpenResult>({ kind: "self" }),
				NotSignedIn: () => Effect.succeed<OpenResult>({ kind: "signedOut" }),
				BadOrigin: unavailable,
				D1Failed: unavailable,
				UserUnavailable: unavailable,
				HttpClientError: unavailable,
				SchemaError: unavailable,
			}),
		),
	)
