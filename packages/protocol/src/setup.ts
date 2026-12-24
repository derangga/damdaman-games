import { Schema } from "effect"
import { PointId, RoomId, Seat, Seq, UserId } from "./ids"
import { Title } from "./titles"

// A Map has no JSON form. `toCodecJson` encodes it as an array of `[key, value]` entries.
const JsonMap = <K extends Schema.Constraint, V extends Schema.Constraint>(key: K, value: V) =>
	Schema.toCodecJson(Schema.ReadonlyMap(key, value))

/** Epoch milliseconds. */
const Millis = Schema.Int

/**
 * The clock ("Turn clock" in the rules): each player has a bank that runs only on their turn, and each move adds the
 * increment. A player who has not acted for `afkCheckSeconds` is asked whether they are still there, and has
 * `afkAnswerSeconds` to say yes. The Worker reads its own values from config. These defaults are what the copy says.
 */
export const CLOCK = {
	bankSeconds: 300,
	incrementSeconds: 5,
	afkCheckSeconds: 60,
	afkAnswerSeconds: 15,
} as const

/** How long both players have to connect before the match is aborted. */
export const START_SECONDS = 20

/** The opening scene plays this long once both players are there. The first turn gets it on top of its bank. */
export const OPENING_MS = 3500

export const Mode = Schema.Literals([10, 16])
export type Mode = typeof Mode.Type

export const PresetName = Schema.Literals(["klasik", "wajib-makan", "raja-terbang"])
export type PresetName = typeof PresetName.Type

export const RulesConfig = Schema.Struct({
	mode: Mode,
	backwardMove: Schema.Boolean,
	mustCapture: Schema.Boolean,
	damPenalty: Schema.Literals([0, 1, 2, 3]),
	mustContinueJump: Schema.Boolean,
	king: Schema.Literals(["oddSteps", "flying", "none"]),
	promotionTarget: Schema.Literals(["apex", "farRow"]),
	drawAfterQuietMoves: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type RulesConfig = typeof RulesConfig.Type

export const MatchSetup = Schema.Struct({
	rules: RulesConfig,
	preset: Schema.Literals([...PresetName.literals, "custom"]),
})
export type MatchSetup = typeof MatchSetup.Type

export const Stone = Schema.Struct({ seat: Seat, king: Schema.Boolean })
export type Stone = typeof Stone.Type

/** Who must pay a DAM, and how many stones. */
export const PendingDam = Schema.NullOr(Schema.Struct({ against: Seat, count: Schema.Int }))

export const GameState = Schema.Struct({
	rules: RulesConfig,
	board: JsonMap(PointId, Stone), // empty points are absent
	turn: Seat,
	pendingDam: PendingDam,
	quietMoves: Schema.Int, // turns since the last capture or DAM
	positions: JsonMap(Schema.String, Schema.Int), // position key to times seen since the last capture or DAM
	ply: Schema.Int, // turns played
})
export type GameState = typeof GameState.Type

/** 2 or more points. */
export const Turn = Schema.Struct({ seat: Seat, path: Schema.Array(PointId) })
export type Turn = typeof Turn.Type

export const PlayerCard = Schema.Struct({
	userId: UserId,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	/** The title the player wears. Absent for none, and in cards that User objects stored before titles. */
	title: Schema.optionalKey(Title),
	connected: Schema.Boolean,
})
export type PlayerCard = typeof PlayerCard.Type

export const RoomStatus = Schema.Literals(["waiting", "playing", "ended", "closed"])
export type RoomStatus = typeof RoomStatus.Type

export const WinReason = Schema.Literals([
	"no_stones",
	"no_moves",
	"timeout",
	"disconnect",
	"resign",
	"abandoned", // the player to move left a still-there check unanswered
])
export type WinReason = typeof WinReason.Type

export const DrawReason = Schema.Literals(["quiet_moves", "repetition", "agreed"])
export type DrawReason = typeof DrawReason.Type

export const MatchSummary = Schema.Struct({
	roomId: RoomId,
	setup: MatchSetup,
	seats: Schema.Struct({ A: UserId, B: UserId }),
	firstSeat: Seat,
	result: Schema.Union([
		Schema.Struct({ kind: Schema.Literal("win"), winner: Seat, reason: WinReason }),
		Schema.Struct({ kind: Schema.Literal("draw"), reason: DrawReason }),
		Schema.Struct({ kind: Schema.Literal("aborted") }),
	]),
	turns: Schema.Int,
	startedAt: Millis,
	endedAt: Millis,
})
export type MatchSummary = typeof MatchSummary.Type

const SeatCounts = Schema.Struct({ A: Schema.Int, B: Schema.Int })

/** What the result screen counts besides captures, per seat: kings made and DAM calls claimed. */
export const MatchStats = Schema.Struct({ kings: SeatCounts, dams: SeatCounts })
export type MatchStats = typeof MatchStats.Type

export const MatchView = Schema.Struct({
	seq: Seq,
	roomId: RoomId,
	setup: MatchSetup,
	seats: Schema.Struct({ A: PlayerCard, B: PlayerCard }),
	you: Seat,
	game: GameState,
	turnDeadline: Millis, // server time: when the bank of the seat to move runs out
	serverNow: Millis, // lets the client work out its clock offset
	banks: Schema.Struct({ A: Schema.Int, B: Schema.Int }), // ms each seat has left, as of `serverNow`
	afkDeadline: Schema.NullOr(Millis), // server time: when an unanswered still-there check ends the match
	drawOffer: Schema.NullOr(Seat),
	status: RoomStatus,
	stats: MatchStats,
	startedAt: Millis, // server time, the same as `MatchSummary.startedAt`
})
export type MatchView = typeof MatchView.Type

/** What a client sees. The internal `accepting` shows as `invited`. */
export const UserStatus = Schema.Literals(["idle", "queued", "invited", "inviting", "in_match"])
export type UserStatus = typeof UserStatus.Type

/** An invite gets this long to be answered. The Worker sets `expiresAt` from it, and the client ring never starts above it. */
export const INVITE_ANSWER_MS = 30_000

export const InviteClosedReason = Schema.Literals([
	"declined",
	"expired",
	"cancelled",
	"busy",
	"accepted_elsewhere",
])
export type InviteClosedReason = typeof InviteClosedReason.Type
