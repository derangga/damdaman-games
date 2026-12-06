import { presetRules } from "@damdaman/engine"
import { UserId } from "@damdaman/protocol"
import type { MatchSetup } from "@damdaman/protocol"
import { Effect, Schedule, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { newRoomId } from "../domain/ids.ts"
import { RoomNs } from "../services/room-ns.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { failed, onlyD1, unavailable } from "./respond.ts"

class BadBody extends Schema.TaggedError<BadBody>()("BadBody", {}) {}

const DevMatchBody = Schema.Struct({ opponent: UserId })

/** Klasik with 16 stones, the preset the lobby offers first. */
const setup: MatchSetup = { rules: presetRules("klasik", 16), preset: "klasik" }

/**
 * POST /api/dev/match: a Room for the caller (seat A, moves first) and `opponent` (seat B), until the Matchmaker
 * exists in Phase 4. Registered only in local dev, with `/auth/dev`.
 */
export const devMatch = (cookie: SessionCookie) =>
	Effect.fn("http.devMatch")(
		function* () {
			const caller = yield* authenticate(cookie)
			const { opponent } = yield* HttpServerRequest.schemaBodyJson(DevMatchBody).pipe(
				Effect.mapError(() => new BadBody()),
			)
			const roomId = yield* newRoomId
			const rooms = yield* RoomNs
			// "Error policy": an RPC call is retried twice with 100 ms between tries.
			yield* rooms
				.init(roomId, setup, { A: caller, B: opponent }, "A")
				.pipe(Effect.retry({ times: 2, schedule: Schedule.spaced("100 millis") }))
			return HttpServerResponse.jsonUnsafe({ roomId })
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					BadBody: () => Effect.succeed(failed(400, "BadOpponent")),
					D1Failed: unavailable(503, "D1Failed"),
					RpcFailed: unavailable(502, "RoomUnavailable"),
				}),
			),
	)
