import { Schema } from "effect"
import { InviteId, PointId, Seq, UserId } from "./ids"
import { MatchSetup, Mode, PresetName } from "./setup"

/** Every message a client sends, on the lobby and the room socket. The tag is `_tag`. */
export const ClientMsg = Schema.TaggedUnion({
	// Lobby
	"queue:join": { mode: Mode, preset: PresetName },
	"queue:leave": {},
	"invite:send": { to: UserId, setup: MatchSetup },
	"invite:cancel": { inviteId: InviteId },
	"invite:accept": { inviteId: InviteId },
	"invite:decline": { inviteId: InviteId },
	// Room
	"room:sync": {},
	"game:turn": { seq: Seq, path: Schema.Array(PointId) },
	"game:claim_dam": { seq: Seq, points: Schema.Array(PointId) },
	"game:resign": { seq: Seq },
	"game:offer_draw": { seq: Seq },
	"game:answer_draw": { seq: Seq, accept: Schema.Boolean },
	"room:rematch": {},
	"room:leave": {},
})
export type ClientMsg = typeof ClientMsg.Type
