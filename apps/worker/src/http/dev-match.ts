import { presetRules } from "@damdaman/engine"
import { UserId } from "@damdaman/protocol"
import type { MatchSetup } from "@damdaman/protocol"
import { Effect, Predicate, Schedule, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { newRoomId } from "../domain/ids.ts"
import { RoomNs } from "../services/room-ns.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"

class BadBody extends Schema.TaggedError<BadBody>()("BadBody", {}) {}

const DevMatchBody = Schema.Struct({ opponent: UserId })

/** Klasik with 16 stones, the preset the lobby offers first. */
const setup: MatchSetup = { rules: presetRules("klasik", 16), preset: "klasik" }

const failed = (status: number, error: string) =>
	HttpServerResponse.jsonUnsafe({ error }, { status })

const onlyD1 = Predicate.isTagged("D1Failed")

/**
 * POST /api/dev/match: a Room for the caller (seat A, moves first) and `opponent` (seat B), until the Matchmaker
 * exists in Phase 4. Registered only in local dev, with `/auth/dev`.
 */
export const devMatch = (cookie: SessionCookie) =>
	Effect.fn("http.devMatch")(
		function* () {
			const caller = yield* authenticate(cookie)
			// A bad cookie and a bad body are both schema errors, so the body's gets its own tag to tell them apart.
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
					SchemaError: () => Effect.succeed(failed(401, "NotSignedIn")),
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					BadBody: () => Effect.succeed(failed(400, "BadOpponent")),
					D1Failed: () => Effect.succeed(failed(503, "D1Failed")),
					RpcFailed: () => Effect.succeed(failed(502, "RoomUnavailable")),
				}),
			),
	)
