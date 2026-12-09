import {
	DrawReason,
	HISTORY_PAGE_SIZE,
	HistoryFilter,
	HistoryOutcome,
	MatchSetup,
	Mode,
	RoomId,
	Seat,
	UserId,
	WinReason,
} from "@damdaman/protocol"
import type {
	HistoryCursor,
	HistoryEntry,
	HistoryPage,
	HistoryTotals,
	MatchSummary,
} from "@damdaman/protocol"
import { Context, Effect, Layer, Schema } from "effect"
import { Db } from "./db.ts"
import type { D1Failed } from "./db.ts"

/**
 * The match history in D1. `save` is "Save a finished match": a `matches` row and two `match_players` rows in one
 * batch, all `INSERT OR IGNORE`, so a retry from the Room's outbox never adds a duplicate. A seat whose user is deleted gets no row. Production and tests both
 * run `layerHistoryDb` on `Db`: D1 in production, SQLite in memory in tests.
 */
export class History extends Context.Service<
	History,
	{ readonly save: (summary: MatchSummary) => Effect.Effect<void, D1Failed> }
>()("History") {}

const outcomeOf = (result: MatchSummary["result"], seat: Seat) => {
	if (result.kind !== "win") {
		return result.kind
	}
	return result.winner === seat ? "win" : "loss"
}

export const layerHistoryDb = Layer.effect(
	History,
	Effect.gen(function* () {
		const db = yield* Db
		return {
			save: ({ roomId, setup, seats, firstSeat, result, turns, startedAt, endedAt }) =>
				db.batch([
					{
						sql: `INSERT OR IGNORE INTO matches
							(room_id, mode, preset, rules, first_seat, result, winner_seat, reason, turns, started_at, ended_at)
							VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
						params: [
							roomId,
							setup.rules.mode,
							setup.preset,
							JSON.stringify(setup.rules),
							firstSeat,
							result.kind,
							result.kind === "win" ? result.winner : null,
							result.kind === "aborted" ? null : result.reason,
							turns,
							startedAt,
							endedAt,
						],
					},
					...(["A", "B"] as const).map((seat) => ({
						// A deleted player has no `users` row, and `INSERT OR IGNORE` does not skip a foreign-key error, so check first.
						sql: `INSERT OR IGNORE INTO match_players (room_id, user_id, seat, outcome, ended_at)
							SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`,
						params: [roomId, seats[seat], seat, outcomeOf(result, seat), endedAt, seats[seat]],
					})),
				]),
		}
	}),
)

const PageRow = Schema.Struct({
	room_id: RoomId,
	mode: Mode,
	preset: MatchSetup.fields.preset,
	reason: Schema.NullOr(Schema.Union([WinReason, DrawReason])),
	turns: Schema.Int,
	started_at: Schema.Int,
	ended_at: Schema.Int,
	seat: Seat,
	outcome: HistoryOutcome,
})
const OpponentRow = Schema.Struct({
	room_id: RoomId,
	user_id: UserId,
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
})

// D1 rows are our own data, so a row that does not decode is a bug: die.
const decodeRows = <S extends Schema.Constraint>(schema: S, rows: ReadonlyArray<unknown>) =>
	Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(Effect.orDie)

const TotalRow = Schema.Struct({ outcome: HistoryFilter, n: Schema.Int })

/** The user, then the outcome filter if there is one, then the rows older than the cursor if there is one. */
const pageWhere = (
	userId: UserId,
	{ cursor, outcome }: { readonly cursor?: HistoryCursor; readonly outcome?: HistoryFilter },
) => {
	const filter =
		outcome === undefined
			? { clause: "", params: [] }
			: { clause: " AND mp.outcome = ?", params: [outcome] }
	if (cursor === undefined) {
		return { clause: filter.clause, params: [userId, ...filter.params] }
	}
	const [endedAt, , roomId] = cursor
	return {
		clause: `${filter.clause} AND (mp.ended_at < ? OR (mp.ended_at = ? AND mp.room_id < ?))`,
		params: [userId, ...filter.params, endedAt, endedAt, roomId],
	}
}

/** Wins, losses and draws over all of this user's matches. Aborted ones are left out of the query, so they count in none. */
export const loadTotals = Effect.fn("history.loadTotals")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* decodeRows(
		TotalRow,
		yield* db.query(
			`SELECT outcome, COUNT(*) AS n FROM match_players
			WHERE user_id = ? AND outcome != 'aborted'
			GROUP BY outcome`,
			[userId],
		),
	)
	const count = (outcome: HistoryFilter) => rows.find((row) => row.outcome === outcome)?.n ?? 0
	return { win: count("win"), loss: count("loss"), draw: count("draw") } satisfies HistoryTotals
})

/**
 * "Load history": up to `HISTORY_PAGE_SIZE` finished matches of this user, newest first, after `cursor` (none for the
 * first page) and only those with this `outcome` (none for all of them, aborted included). `nextCursor` is set only when
 * a match follows the page. The order is `ended_at` then `room_id`, so matches that end in the same millisecond keep one
 * order and a page never repeats or skips one, inside a filter too. The opponents of the page come from one more query.
 * A player whose account is gone has no `match_players` row left (`ON DELETE CASCADE`), so the opponent is null.
 * `totals` come from one more count, over all matches, so the filter and the cursor do not change them.
 */
export const loadHistoryPage = Effect.fn("history.loadPage")(function* (
	userId: UserId,
	{ cursor, outcome }: { readonly cursor?: HistoryCursor; readonly outcome?: HistoryFilter } = {},
) {
	const db = yield* Db
	const totals = yield* loadTotals(userId)
	const after = pageWhere(userId, { cursor, outcome })
	// One row more than a page: a 21st row is how `nextCursor` knows something follows.
	const fetched = yield* decodeRows(
		PageRow,
		yield* db.query(
			`SELECT m.room_id, m.mode, m.preset, m.reason, m.turns, m.started_at, m.ended_at, mp.seat, mp.outcome
			FROM match_players mp
			JOIN matches m ON m.room_id = mp.room_id
			WHERE mp.user_id = ?${after.clause}
			ORDER BY mp.ended_at DESC, mp.room_id DESC
			LIMIT ${HISTORY_PAGE_SIZE + 1}`,
			after.params,
		),
	)
	const rows = fetched.slice(0, HISTORY_PAGE_SIZE)
	if (rows.length === 0) {
		return { matches: [], nextCursor: null, totals } satisfies HistoryPage
	}
	const opponents = yield* decodeRows(
		OpponentRow,
		yield* db.query(
			`SELECT mp.room_id, mp.user_id, u.display_name, u.avatar_url
			FROM match_players mp
			JOIN users u ON u.id = mp.user_id
			WHERE mp.room_id IN (${rows.map(() => "?").join(", ")}) AND mp.user_id != ?`,
			[...rows.map((row) => row.room_id), userId],
		),
	)
	const opponentIn = new Map(opponents.map((row) => [row.room_id, row]))
	const matches = rows.map((row): HistoryEntry => {
		const opponent = opponentIn.get(row.room_id)
		return {
			roomId: row.room_id,
			mode: row.mode,
			preset: row.preset,
			seat: row.seat,
			outcome: row.outcome,
			reason: row.reason,
			opponent:
				opponent === undefined
					? null
					: {
							userId: opponent.user_id,
							name: opponent.display_name,
							avatarUrl: opponent.avatar_url,
							connected: false,
						},
			turns: row.turns,
			startedAt: row.started_at,
			endedAt: row.ended_at,
		}
	})
	const last = rows.at(-1)
	return {
		matches,
		nextCursor:
			fetched.length > HISTORY_PAGE_SIZE && last !== undefined
				? ([last.ended_at, ".", last.room_id] as const)
				: null,
		totals,
	} satisfies HistoryPage
})
