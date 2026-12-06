import { Schema } from "effect"
import { RoomId, Seat } from "./ids"
import { DrawReason, MatchSetup, Mode, PlayerCard, WinReason } from "./setup"

/** One page of `GET /api/history`. Newest first, at most `HISTORY_PAGE_SIZE`. */
export const HISTORY_PAGE_SIZE = 20

/**
 * `<endedAt>.<roomId>`: where the last row of a page left off. The client keeps it opaque and sends it back as
 * `?cursor=`. Decodes to `[endedAt, ".", roomId]`.
 */
export const HistoryCursor = Schema.TemplateLiteralParser([
	Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
	".",
	RoomId,
])
export type HistoryCursor = typeof HistoryCursor.Type

export const HistoryOutcome = Schema.Literals(["win", "loss", "draw", "aborted"])
export type HistoryOutcome = typeof HistoryOutcome.Type

export const HistoryEntry = Schema.Struct({
	roomId: RoomId,
	mode: Mode,
	// The same set as `MatchSetup.preset`: a finished custom match is in the history too.
	preset: MatchSetup.fields.preset,
	seat: Seat,
	outcome: HistoryOutcome,
	reason: Schema.NullOr(Schema.Union([WinReason, DrawReason])),
	/** Null when the opponent's account is gone: shown as "Deleted player". */
	opponent: Schema.NullOr(PlayerCard),
	turns: Schema.Int,
	startedAt: Schema.Int,
	endedAt: Schema.Int,
})
export type HistoryEntry = typeof HistoryEntry.Type

export const HistoryPage = Schema.Struct({
	matches: Schema.Array(HistoryEntry),
	/** Null on the last page. */
	nextCursor: Schema.NullOr(Schema.String),
})
export type HistoryPage = typeof HistoryPage.Type
