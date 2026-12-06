import type { UserId } from "@damdaman/protocol"
import { Context } from "effect"
import type { Effect } from "effect"
import type { MmKey } from "../domain/matchmaker-key.ts"
import type { RpcFailed } from "./room-ns.ts"

/**
 * The Matchmaker namespace, as the User object uses it: a call to the Matchmaker with this key. Both calls are safe
 * to receive twice ("Calls between objects"). Tests swap in a fake.
 */
export class MatchmakerNs extends Context.Service<
	MatchmakerNs,
	{
		/** Adds the user to the waiting list once, and pairs the first two while two wait. */
		readonly join: (key: MmKey, userId: UserId) => Effect.Effect<void, RpcFailed>
		/** Removes the user. Does nothing for a user who is not waiting. */
		readonly leave: (key: MmKey, userId: UserId) => Effect.Effect<void, RpcFailed>
	}
>()("MatchmakerNs") {}
