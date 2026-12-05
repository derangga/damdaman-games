import { Schema } from "effect"
import { SocketError } from "./errors"
import { InviteId, PointId, RoomId, Seat, Seq, UserId } from "./ids"
import {
	InviteClosedReason,
	MatchSetup,
	MatchSummary,
	MatchView,
	PendingDam,
	PlayerCard,
	UserStatus,
} from "./setup"

/** An invite sent to this user. The doc leaves the shape of `invitesIn` open: it is the `invite:received` fields. */
export const InviteIn = Schema.Struct({
	inviteId: InviteId,
	from: PlayerCard,
	setup: MatchSetup,
	expiresAt: Schema.Int,
})
export type InviteIn = typeof InviteIn.Type

/** The invite this user sent. The doc leaves its shape open: the client already knows the invitee's card, so `to` is an id. */
export const InviteOut = Schema.Struct({
	inviteId: InviteId,
	to: UserId,
	setup: MatchSetup,
	expiresAt: Schema.Int,
})
export type InviteOut = typeof InviteOut.Type

/** Every message the server sends, on the lobby and the room socket. The tag is `_tag`. */
export const ServerMsg = Schema.TaggedUnion({
	// Lobby
	"lobby:status": {
		status: UserStatus,
		invitesIn: Schema.Array(InviteIn),
		inviteOut: Schema.NullOr(InviteOut),
	},
	"match:found": { roomId: RoomId, opponent: PlayerCard },
	"invite:received": InviteIn.fields,
	"invite:closed": { inviteId: InviteId, reason: InviteClosedReason },
	error: { tag: Schema.String, message: Schema.String },
	// Room
	"room:snapshot": { view: MatchView },
	"game:turn_played": {
		seq: Seq,
		seat: Seat,
		path: Schema.Array(PointId),
		captured: Schema.Array(PointId),
		promoted: Schema.Boolean,
		pendingDam: PendingDam,
		turnDeadline: Schema.Int,
	},
	"game:dam_claimed": { seq: Seq, seat: Seat, points: Schema.Array(PointId) },
	"game:draw_offered": { seq: Seq, by: Seat },
	// `reconnectDeadline` is null while the seat is connected. The doc does not say.
	"game:presence": {
		seq: Seq,
		seat: Seat,
		connected: Schema.Boolean,
		reconnectDeadline: Schema.NullOr(Schema.Int),
	},
	"room:ended": { seq: Seq, summary: MatchSummary },
	"room:rematch_state": { seq: Seq, ready: Schema.Array(Seat), deadline: Schema.Int },
	"room:moved": { newRoomId: RoomId },
	"game:rejected": { seq: Seq, error: SocketError },
})
export type ServerMsg = typeof ServerMsg.Type
