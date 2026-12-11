import type { UserId } from "@damdaman/protocol"
import { Context } from "effect"
import type { Effect } from "effect"
import type { MmKey } from "../domain/matchmaker-key.ts"
import type { RpcFailed } from "./room-ns.ts"

/** Both calls are safe to receive twice. */
export class MatchmakerNs extends Context.Service<
	MatchmakerNs,
	{
		readonly join: (key: MmKey, userId: UserId) => Effect.Effect<void, RpcFailed>
		readonly leave: (key: MmKey, userId: UserId) => Effect.Effect<void, RpcFailed>
	}
>()("MatchmakerNs") {}
