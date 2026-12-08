import { board } from "@damdaman/engine"
import { Schema } from "effect"
import { InviteId, PointId, Seq, UserId } from "./ids"
import { MatchSetup, Mode, PresetName } from "./setup"

// No legal path or DAM claim holds more points than the biggest board has.
const Points = Schema.Array(PointId).check(Schema.isMaxLength(board(16).points.length))

/** Every message a client sends, on the lobby and the room socket. The tag is `_tag`. */
export const ClientMsg = Schema.TaggedUnion({
	// Lobby
	"queue:join": { mode: Mode, preset: PresetName },
	"queue:leave": {},
	"invite:send": { setup: MatchSetup },
	"invite:cancel": { inviteId: InviteId },
	"invite:accept": { inviteId: InviteId },
	"invite:decline": { inviteId: InviteId },
	// Room
	"room:sync": {},
	"game:turn": { seq: Seq, path: Points },
	"game:claim_dam": { seq: Seq, points: Points },
	"game:resign": { seq: Seq },
	"game:offer_draw": { seq: Seq },
	"game:answer_draw": { seq: Seq, accept: Schema.Boolean },
	// No seq: a tap that crosses a move must not come back as stale.
	"game:present": {},
	"room:rematch": {},
	"room:leave": {},
})
export type ClientMsg = typeof ClientMsg.Type

/** The body of `POST /api/invites/open`: the signed-in player opens the invite link `/i/:from/:inviteId`. */
export const OpenInvite = Schema.Struct({ from: UserId, inviteId: InviteId })
export type OpenInvite = typeof OpenInvite.Type
