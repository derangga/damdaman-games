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

/** `?outcome=`: the matches a player won, lost or drew. No filter is all matches, aborted ones included. */
export const HistoryFilter = Schema.Literals(["win", "loss", "draw"])
export type HistoryFilter = typeof HistoryFilter.Type

/** How many matches the player won, lost and drew. Aborted matches are in none of the three. */
export const HistoryTotals = Schema.Struct({
	win: Schema.Int,
	loss: Schema.Int,
	draw: Schema.Int,
})
export type HistoryTotals = typeof HistoryTotals.Type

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
	/** Null on the last page. The client sends it back as it decoded it, and the contract encodes it to `?cursor=`. */
	nextCursor: Schema.NullOr(HistoryCursor),
	/** Over all of the player's matches, whatever the filter and the cursor. Every page carries it. */
	totals: HistoryTotals,
})
export type HistoryPage = typeof HistoryPage.Type
