import { OpenInvite } from "@damdaman/protocol"
import type { InviteClosedBody } from "@damdaman/protocol"
import { Effect } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { loadProfile } from "../domain/auth.ts"
import { cardOf } from "../services/profiles.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { failed, onlyD1, unavailable } from "./respond.ts"
import { checkOrigin } from "./socket.ts"

/**
 * POST /api/invites/open: the signed-in player opens an invite link. The Origin and the session are checked like
 * every route, the opener's card comes from D1, and the inviter's User object takes the opener as the invitee. The
 * answers follow "Invite a friend": 204, or `InviteClosed` 404 with its reason, `InvalidTarget` 400, `InviteTaken` 409,
 * and 503 when the User object does not answer after the retries, or reports that its delivery to the opener failed
 * (the invite is expired then, so a retry would only find it closed).
 */
export const openInvite = (cookie: SessionCookie, appOrigin: string) =>
	Effect.fn("http.openInvite")(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			const opener = yield* authenticate(cookie)
			const { from, inviteId } = yield* HttpServerRequest.schemaBodyJson(OpenInvite)
			const card = cardOf(opener, yield* loadProfile(opener))
			// The retry wraps the call alone: the session lookup and the card load have their own policy.
			yield* retryRpc(
				UserNs.use((users) => users.openInvite(from, inviteId, card)),
				{ target: from },
			)
			return HttpServerResponse.empty({ status: 204 })
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.succeed(failed(403, "BadOrigin")),
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					SchemaError: () => Effect.succeed(failed(400, "BadBody")),
					HttpServerError: () => Effect.succeed(failed(400, "BadBody")),
					InviteClosed: (error) =>
						Effect.succeed(
							HttpServerResponse.jsonUnsafe(
								{ error: "InviteClosed", reason: error.reason } satisfies InviteClosedBody,
								{ status: 404 },
							),
						),
					InvalidTarget: () => Effect.succeed(failed(400, "InvalidTarget")),
					InviteTaken: () => Effect.succeed(failed(409, "InviteTaken")),
					D1Failed: unavailable(503, "D1Failed"),
					RpcFailed: unavailable(503, "UserUnavailable"),
				}),
			),
	)
