import type { MatchSummary, Seat } from "@damdaman/protocol"
import { Context, Effect, Layer } from "effect"
import { Db } from "./db.ts"
import type { D1Failed } from "./db.ts"

/**
 * The match history in D1. `save` is "Save a finished match": a `matches` row and two `match_players` rows in one
 * batch, all `INSERT OR IGNORE`, so a retry from the Room's outbox never adds a duplicate. Production and tests both
 * run `layerHistoryDb` on `Db`: D1 in production, SQLite in memory in tests.
 */
export class History extends Context.Service<
	History,
	{ readonly save: (summary: MatchSummary) => Effect.Effect<void, D1Failed> }
>()("History") {}

const outcomeOf = (result: MatchSummary["result"], seat: Seat) =>
	result.kind === "win" ? (result.winner === seat ? "win" : "loss") : result.kind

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
						sql: `INSERT OR IGNORE INTO match_players (room_id, user_id, seat, outcome, ended_at)
							VALUES (?, ?, ?, ?, ?)`,
						params: [roomId, seats[seat], seat, outcomeOf(result, seat), endedAt],
					})),
				]),
		}
	}),
)
