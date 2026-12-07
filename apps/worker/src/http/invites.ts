import { Api } from "@damdaman/protocol"
import type { OpenInvite } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { loadProfile } from "../domain/auth.ts"
import { cardOf } from "../services/profiles.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { onlyD1, unavailableAs } from "./respond.ts"
import { checkOrigin } from "./socket.ts"

/**
 * POST /api/invites/open: the signed-in player opens an invite link. The session and the Origin are checked like
 * every route, the opener's card comes from D1, and the inviter's User object takes the opener as the invitee. The
 * answers follow "Invite a friend": 204, or `InviteClosed` 404 with its reason, `InvalidTarget` 400, `InviteTaken` 409,
 * and 503 when the User object does not answer after the retries, or reports that its delivery to the opener failed
 * (the invite is expired then, so a retry would only find it closed).
 */
const openInvite = (appOrigin: string) =>
	Effect.fn("http.openInvite")(
		function* ({ from, inviteId }: OpenInvite) {
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			const { userId: opener } = yield* Api.CurrentSession
			const card = cardOf(opener, yield* loadProfile(opener))
			// The retry wraps the call alone: the session lookup and the card load have their own policy.
			yield* retryRpc(
				UserNs.use((users) => users.openInvite(from, inviteId, card)),
				{ target: from },
			)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.fail(new Api.BadOrigin()),
					NotSignedIn: () => Effect.fail(new Api.NotSignedIn()),
					InviteClosed: ({ reason }) => Effect.fail(new Api.InviteClosed({ reason })),
					InvalidTarget: () => Effect.fail(new Api.InvalidTarget()),
					InviteTaken: () => Effect.fail(new Api.InviteTaken()),
					D1Failed: unavailableAs("D1Failed", Api.D1Failed),
					RpcFailed: unavailableAs("UserUnavailable", Api.UserUnavailable),
				}),
			),
	)

/** The `invites` group of `Api.DamdamanApi`. */
export const invitesGroup = (appOrigin: string) =>
	HttpApiBuilder.group(Api.DamdamanApi, "invites", (handlers) =>
		handlers.handle("open", ({ payload }) => openInvite(appOrigin)(payload)),
	)
