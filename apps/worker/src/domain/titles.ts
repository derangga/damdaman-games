import { COMPUTER_TITLES, Title } from "@damdaman/protocol"
import type { ComputerLevel, UserId } from "@damdaman/protocol"
import { Clock, Effect, Schema } from "effect"
import { Db } from "../services/db.ts"

export class TitleLocked extends Schema.TaggedError<TitleLocked>()("TitleLocked", {}) {}

/** A shorter win does not count, so two players cannot trade instant resigns. */
export const MIN_TURNS = 10

/**
 * Counts from the saved matches, so running it twice adds nothing. A deleted opponent has no row: that win counts
 * towards the total, but not as a different player. The titles are a JSON list because D1 refuses a `UNION` of more
 * than 5 selects, which the SQLite in the tests allows.
 */
const UNLOCK = `WITH wins AS (
	SELECT m.reason, m.preset, theirs.user_id AS opponent
	FROM match_players mine
	JOIN matches m ON m.room_id = mine.room_id
	LEFT JOIN match_players theirs ON theirs.room_id = mine.room_id AND theirs.user_id != mine.user_id
	WHERE mine.user_id = ?1 AND mine.outcome = 'win' AND m.turns >= ${MIN_TURNS}
),
beaten AS (SELECT COUNT(DISTINCT opponent) AS players, COUNT(*) AS total FROM wins),
latest AS (
	SELECT mine.outcome
	FROM match_players mine
	JOIN matches m ON m.room_id = mine.room_id
	WHERE mine.user_id = ?1 AND mine.outcome != 'aborted' AND (mine.outcome != 'win' OR m.turns >= ${MIN_TURNS})
	ORDER BY mine.ended_at DESC, mine.room_id DESC
	LIMIT 10
),
earned AS (
	SELECT value AS title FROM json_each('["jago","pendekar","senopati","mahapatih","cakrawarti","juru-kunci","tiga-jurus","kebal"]'), beaten
	WHERE CASE value
		WHEN 'jago' THEN players >= 10
		WHEN 'pendekar' THEN players >= 50
		WHEN 'senopati' THEN total >= 100
		WHEN 'mahapatih' THEN total >= 500
		WHEN 'cakrawarti' THEN total >= 1000
		WHEN 'juru-kunci' THEN EXISTS (SELECT 1 FROM wins WHERE reason = 'no_moves')
		WHEN 'tiga-jurus' THEN (SELECT COUNT(DISTINCT preset) FROM wins WHERE preset != 'custom') = 3
		WHEN 'kebal' THEN (SELECT COUNT(*) FROM latest WHERE outcome = 'win') = 10
	END
)
INSERT OR IGNORE INTO achievements (user_id, title, unlocked_at)
SELECT ?1, title, ?2 FROM earned WHERE EXISTS (SELECT 1 FROM users WHERE id = ?1)`

export const unlockStatement = (userId: UserId, at: number) => ({
	sql: UNLOCK,
	params: [userId, at],
})

const UnlockedRow = Schema.Struct({ title: Title, unlocked_at: Schema.Int })
const WornRow = Schema.Struct({ title: Schema.NullOr(Title) })

// D1 rows are our own data, so a row that does not decode is a bug: die.
const decodeRows = <S extends Schema.Constraint>(schema: S, rows: ReadonlyArray<unknown>) =>
	Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(Effect.orDie)

const unlockedOf = Effect.fn("titles.unlockedOf")(function* (userId: UserId) {
	const db = yield* Db
	return yield* decodeRows(
		UnlockedRow,
		yield* db.query("SELECT title, unlocked_at FROM achievements WHERE user_id = ?", [userId]),
	)
})

/** The titles a save at `at` unlocked. A retried save gives the same answer. */
export const unlockedAt = Effect.fn("titles.unlockedAt")(function* (userId: UserId, at: number) {
	const rows = yield* unlockedOf(userId)
	return rows.filter((row) => row.unlocked_at === at).map((row) => row.title)
})

export const wornTitle = Effect.fn("titles.wornTitle")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* decodeRows(
		WornRow,
		yield* db.query("SELECT title FROM users WHERE id = ?", [userId]),
	)
	return rows[0]?.title ?? null
})

/** Unlocks first, so matches from before titles existed count too. */
export const loadTitles = Effect.fn("titles.loadTitles")(function* (userId: UserId) {
	const db = yield* Db
	yield* db.batch([unlockStatement(userId, yield* Clock.currentTimeMillis)])
	const rows = yield* unlockedOf(userId)
	return {
		unlocked: rows.map((row) => ({ title: row.title, unlockedAt: row.unlocked_at })),
		wearing: yield* wornTitle(userId),
	}
})

/** The server never sees these matches, so it takes the client's word. The title is cosmetic. */
export const unlockComputer = Effect.fn("titles.unlockComputer")(function* (
	userId: UserId,
	level: ComputerLevel,
) {
	const db = yield* Db
	const title = COMPUTER_TITLES[level]
	const added = yield* db.query(
		"INSERT OR IGNORE INTO achievements (user_id, title, unlocked_at) VALUES (?, ?, ?) RETURNING title",
		[userId, title, yield* Clock.currentTimeMillis],
	)
	return added.length > 0 ? [title] : []
})

export const wearTitle = Effect.fn("titles.wearTitle")(function* (
	userId: UserId,
	title: Title | null,
) {
	const db = yield* Db
	const updated = yield* db.query(
		`UPDATE users SET title = ?2 WHERE id = ?1
			AND (?2 IS NULL OR EXISTS (SELECT 1 FROM achievements WHERE user_id = ?1 AND title = ?2))
			RETURNING id`,
		[userId, title],
	)
	if (updated.length === 0) {
		return yield* new TitleLocked()
	}
})
