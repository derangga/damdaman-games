import { Schema } from "effect"
import { SocketError } from "./errors"
import { InviteId, PointId, RoomId, Seat, Seq } from "./ids"
import {
	InviteClosedReason,
	MatchSetup,
	MatchSummary,
	MatchView,
	PendingDam,
	PlayerCard,
	UserStatus,
} from "./setup"
import { Title } from "./titles"

/** An invite sent to this user. The doc leaves the shape of `invitesIn` open: it is the `invite:received` fields. */
export const InviteIn = Schema.Struct({
	inviteId: InviteId,
	from: PlayerCard,
	setup: MatchSetup,
	expiresAt: Schema.Int,
})
export type InviteIn = typeof InviteIn.Type

/** The invite this user sent, to a friend. `to` is the friend's card. */
export const InviteOut = Schema.Struct({
	inviteId: InviteId,
	to: PlayerCard,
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
	/** A friendship of this user changed, or a request came or went. The client fetches `/api/friends` again. */
	"friends:changed": {},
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
		bank: Schema.Int, // the mover's ms left, the increment included
	},
	"game:dam_claimed": { seq: Seq, seat: Seat, points: Schema.Array(PointId) },
	"game:draw_offered": { seq: Seq, by: Seat },
	"game:presence": {
		seq: Seq,
		seat: Seat,
		connected: Schema.Boolean,
		reconnectDeadline: Schema.NullOr(Schema.Int),
	},
	/** A still-there check for the seat to move: `deadline` is when it loses, or null once it has answered. Bumps `seq`. */
	"game:afk": { seq: Seq, seat: Seat, deadline: Schema.NullOr(Schema.Int) },
	"room:ended": { seq: Seq, summary: MatchSummary },
	"room:rematch_state": { seq: Seq, ready: Schema.Array(Seat), deadline: Schema.Int },
	/** Titles this player just earned, sent to them alone. Not match state, so it has no `seq`. */
	"room:titles": { unlocked: Schema.Array(Title) },
	"room:moved": { newRoomId: RoomId },
	"game:rejected": { seq: Seq, error: SocketError },
})
export type ServerMsg = typeof ServerMsg.Type
