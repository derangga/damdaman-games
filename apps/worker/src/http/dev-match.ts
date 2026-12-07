import { presetRules } from "@damdaman/engine"
import { Api } from "@damdaman/protocol"
import type { MatchSetup, UserId } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { newRoomId } from "../domain/ids.ts"
import { RoomNs } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { devSignIn } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { unavailableAs } from "./respond.ts"

/** Klasik with 16 stones, the preset the lobby offers first. */
const setup: MatchSetup = { rules: presetRules("klasik", 16), preset: "klasik" }

/**
 * POST /api/dev/match: a Room for the caller (seat A, moves first) and `opponent` (seat B), until the Matchmaker
 * exists in Phase 4. Registered only in local dev, with `/auth/dev`.
 */
const devMatch = Effect.fn("http.devMatch")(
	function* (opponent: UserId) {
		const { userId: caller } = yield* Api.CurrentSession
		const roomId = yield* newRoomId
		const rooms = yield* RoomNs
		// "Error policy": an RPC call is retried twice with 100 ms between tries.
		yield* rooms.init(roomId, setup, { A: caller, B: opponent }, "A").pipe(retryRpc)
		return { roomId }
	},
	(effect) =>
		effect.pipe(
			Effect.catchTag("RpcFailed", unavailableAs("RoomUnavailable", Api.RoomUnavailable)),
		),
)

/** The `dev` group of `Api.DevApi`: local dev only. */
export const devGroup = (cookie: SessionCookie) =>
	HttpApiBuilder.group(Api.DevApi, "dev", (handlers) =>
		handlers
			.handle("signIn", ({ payload }) => devSignIn(cookie)(payload.name))
			.handle("match", ({ payload }) => devMatch(payload.opponent)),
	)
