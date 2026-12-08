import {
	GameState,
	MatchSetup,
	MatchSummary,
	RoomId,
	RoomStatus,
	Seat,
	Seq,
	UserId,
} from "@damdaman/protocol"
import type { MatchStats, PointId } from "@damdaman/protocol"
import { Context, Effect, Layer, Option, Schema } from "effect"

/** Bumped when the tables below change. A Room that wakes with an older version ends as aborted. */
export const SCHEMA_VERSION = 1

export class StorageFailed extends Schema.TaggedError<StorageFailed>()("StorageFailed", {
	message: Schema.String,
}) {}

const Seats = Schema.Struct({ A: UserId, B: UserId })
export type Seats = typeof Seats.Type

const SetupJson = Schema.fromJsonString(MatchSetup)
const SeatsJson = Schema.fromJsonString(Seats)
const GameJson = Schema.fromJsonString(GameState)
const SeatList = Schema.fromJsonString(Schema.Array(Seat))
const SummaryJson = Schema.fromJsonString(MatchSummary)

/** One row of `outbox`: the summary D1 has not taken yet, and how many writes failed. */
const OutboxRow = Schema.Struct({ summary: SummaryJson, attempts: Schema.Int })

/** One joined row of `meta` and `state`. The JSON columns decode with their protocol schemas. */
const RoomRow = Schema.Struct({
	room_id: RoomId,
	setup: SetupJson,
	seats: SeatsJson,
	first_seat: Seat,
	status: RoomStatus,
	created_at: Schema.Int,
	seq: Seq,
	game: GameJson,
	turn_deadline: Schema.NullOr(Schema.Int),
	draw_offer: Schema.NullOr(Seat),
	rematch_ready: SeatList,
	seats_seen: SeatList,
})

export type RoomMeta = {
	readonly roomId: RoomId
	readonly setup: MatchSetup
	readonly seats: Seats
	readonly firstSeat: Seat
	readonly status: RoomStatus
	readonly createdAt: number
}

export type RoomState = {
	readonly seq: number
	readonly game: GameState
	/** Epoch ms. `null` until the match starts. */
	readonly turnDeadline: number | null
	readonly drawOffer: Seat | null
	readonly rematchReady: ReadonlyArray<Seat>
	/** Seats that have connected at least once. Both of them start the match. */
	readonly seatsSeen: ReadonlyArray<Seat>
	/** Kings made and DAM calls so far, from `tallies`. */
	readonly stats: MatchStats
	/**
	 * Each seat's bank from `clock`, saved when its last turn ended. `None` is a full bank: the seat has not moved, or the
	 * Room began before the bank clock. The seat to move runs on `turnDeadline` instead.
	 */
	readonly banks: Readonly<Record<Seat, Option.Option<number>>>
}

/**
 * One row of `deadlines`. A reconnect deadline belongs to a seat. `release` is the mark "the users are not released
 * yet": its row exists from `close` until both `User.release` calls have answered, and its time is the next try.
 * `afk_ask` is when the seat to move is asked whether it is still there, and `afk_answer` is when an unanswered ask
 * ends the match. A playing match has one or the other, never both.
 */
const SEATLESS = [
	"start",
	"turn",
	"afk_ask",
	"afk_answer",
	"rematch",
	"outbox",
	"release",
	"cleanup",
] as const
export type Deadline =
	| { readonly kind: (typeof SEATLESS)[number]; readonly at: number }
	| { readonly kind: "reconnect"; readonly seat: Seat; readonly at: number }

const DeadlineRow = Schema.Union([
	Schema.Struct({
		kind: Schema.Literals(SEATLESS),
		seat: Schema.Literal(""),
		at: Schema.Int,
	}),
	Schema.Struct({ kind: Schema.Literal("reconnect"), seat: Seat, at: Schema.Int }),
])

/** The `seat` column: the seat of a reconnect deadline, empty for the rest. */
const seatColumn = (deadline: Deadline) => (deadline.kind === "reconnect" ? deadline.seat : "")

export type NewRoom = Omit<RoomMeta, "status"> & {
	readonly game: GameState
	/** Epoch ms. `init` saves it as the start deadline. */
	readonly startDeadline: number
}

/**
 * The Room's own SQLite. Production runs it on `ctx.storage.sql` (`room.ts` in `objects`); tests run it on
 * SQLite in memory. Every service method fails with `StorageFailed` only, and callers let that die.
 */
export class RoomStorage extends Context.Service<
	RoomStorage,
	{
		/** Creates the tables if they are missing, and ends the match of a Room that has an older schema. */
		readonly migrate: Effect.Effect<void, StorageFailed>
		readonly load: Effect.Effect<
			Option.Option<{ readonly meta: RoomMeta; readonly state: RoomState }>,
			StorageFailed
		>
		/** `meta`, `state` and the start deadline in one transaction. */
		readonly init: (room: NewRoom) => Effect.Effect<void, StorageFailed>
		/**
		 * Records that the seat connected. When both seats have, a waiting match starts: status `playing`,
		 * `turn_deadline`, the turn and `afk_ask` deadline rows saved, and the start deadline dropped, all in one transaction.
		 */
		readonly markSeen: (
			seat: Seat,
			start: { readonly turnDeadline: number; readonly afkAt: number },
		) => Effect.Effect<void, StorageFailed>
		/**
		 * One transaction: the new `game`, `seq`, `turn_deadline` and the turn deadline row, the mover's `bank` in `clock`,
		 * a fresh `afk_ask` at `afkAt` with no `afk_answer`, a `moves` row (kind turn), and a king counted in `tallies` when
		 * the turn promoted. It drops a pending draw offer unless `seat` made it.
		 */
		readonly commitTurn: (turn: {
			readonly seq: number
			readonly seat: Seat
			readonly game: GameState
			readonly path: ReadonlyArray<PointId>
			readonly captured: ReadonlyArray<PointId>
			/** The turn made a king: `tallies` counts it for `seat`. */
			readonly promoted: boolean
			readonly turnDeadline: number
			/** The mover's ms left, the increment included. */
			readonly bank: number
			readonly afkAt: number
			readonly at: number
		}) => Effect.Effect<void, StorageFailed>
		/**
		 * One transaction: the new `game`, `seq` (the turn deadline stays), a fresh `afk_ask` at `afkAt` with no
		 * `afk_answer`, a `moves` row (kind dam), and a DAM call counted in `tallies`.
		 */
		readonly commitDam: (claim: {
			readonly seq: number
			readonly seat: Seat
			readonly game: GameState
			readonly points: ReadonlyArray<PointId>
			readonly afkAt: number
			readonly at: number
		}) => Effect.Effect<void, StorageFailed>
		readonly setDrawOffer: (seq: number, by: Seat) => Effect.Effect<void, StorageFailed>
		readonly clearDrawOffer: (seq: number) => Effect.Effect<void, StorageFailed>
		/**
		 * One transaction: status `ended`, `seq`, no turn deadline or draw offer, no start, turn, afk or reconnect deadline
		 * rows, the summary in the `outbox`, and the `outbox` deadline (at `outboxAt`) and `rematch` deadline (at
		 * `rematchAt`) saved.
		 */
		readonly endMatch: (
			seq: number,
			summary: MatchSummary,
			at: { readonly rematchAt: number; readonly outboxAt: number },
		) => Effect.Effect<void, StorageFailed>
		/** The summary D1 has not taken yet, with the number of writes that failed. `None` once D1 has it. */
		readonly outbox: Effect.Effect<
			Option.Option<{ readonly summary: MatchSummary; readonly attempts: number }>,
			StorageFailed
		>
		/** One transaction: the `outbox` row and the `outbox` deadline removed. */
		readonly clearOutbox: Effect.Effect<void, StorageFailed>
		/** One transaction: `attempts` saved on the `outbox` row, and the `outbox` deadline moved to `at`. */
		readonly retryOutbox: (attempts: number, at: number) => Effect.Effect<void, StorageFailed>
		/**
		 * One transaction: status `closed`, `rematch_ready` emptied, the `rematch` deadline removed, and the `cleanup` and
		 * `release` deadlines saved. Does nothing unless the status is `ended`. Emptying `rematch_ready` is what keeps
		 * "closed with both seats ready" for a room that closed by a move (`closeMoved`).
		 */
		readonly close: (cleanupAt: number, releaseAt: number) => Effect.Effect<void, StorageFailed>
		/**
		 * One transaction: `seat` added to `rematch_ready`, which a repeat leaves as it is. Answers the seats that are
		 * ready, in the order they pressed. `seq` stays: the ready seats are not match state.
		 */
		readonly markRematchReady: (seat: Seat) => Effect.Effect<ReadonlyArray<Seat>, StorageFailed>
		/**
		 * `close` for a rematch: status `closed`, `rematch_ready` left as it is (both seats: that is how a closed room
		 * says it moved), the `rematch` deadline removed, the `cleanup` deadline saved, and no `release` deadline,
		 * because the users moved to the new room. Answers whether it closed the room, so the one call
		 * that did is the one that tells the sockets. Does nothing unless the status is `ended`.
		 */
		readonly closeMoved: (cleanupAt: number) => Effect.Effect<boolean, StorageFailed>
		/** Empties the Durable Object's storage, tables included. Call `migrate` after it if the instance goes on. */
		readonly deleteAll: Effect.Effect<void, StorageFailed>
		/** Every deadline, earliest first. */
		readonly deadlines: Effect.Effect<ReadonlyArray<Deadline>, StorageFailed>
		/** Saves the deadline, replacing the one of the same kind and seat. */
		readonly putDeadline: (deadline: Deadline) => Effect.Effect<void, StorageFailed>
		/** Removes the deadline of that kind and seat, if there is one. */
		readonly dropDeadline: (deadline: Deadline) => Effect.Effect<void, StorageFailed>
		/** One transaction: the seat's reconnect deadline saved and `seq` + 1. Answers the new `seq`. */
		readonly startReconnect: (seat: Seat, at: number) => Effect.Effect<number, StorageFailed>
		/**
		 * One transaction: the seat's reconnect deadline removed and `seq` + 1. Answers the new `seq`, or `None` when
		 * the seat had no reconnect deadline, and then nothing changes.
		 */
		readonly clearReconnect: (seat: Seat) => Effect.Effect<Option.Option<number>, StorageFailed>
		/** One transaction: `afk_ask` removed, `afk_answer` saved at `answerAt`, and `seq` + 1. Answers the new `seq`. */
		readonly askAfk: (answerAt: number) => Effect.Effect<number, StorageFailed>
		/**
		 * One transaction: `afk_answer` removed, `afk_ask` saved at `askAt`, and `seq` + 1. Answers the new `seq`, or `None`
		 * when no ask was waiting, and then nothing changes.
		 */
		readonly answerAfk: (askAt: number) => Effect.Effect<Option.Option<number>, StorageFailed>
	}
>()("RoomStorage") {}

/** The two things a SQLite needs to give the Room: run a statement, and run several as one transaction. */
export interface SqlRunner {
	readonly exec: (
		sql: string,
		params?: ReadonlyArray<string | number | null>,
	) => ReadonlyArray<Record<string, ArrayBuffer | string | number | null>>
	readonly transaction: <A>(run: () => A) => A
	/** Deletes everything the object stores, alarm included. */
	readonly deleteAll: () => Promise<void>
}

const TABLES = [
	`CREATE TABLE IF NOT EXISTS meta (
		room_id TEXT PRIMARY KEY,
		schema_version INTEGER NOT NULL,
		setup TEXT NOT NULL,
		seats TEXT NOT NULL,
		first_seat TEXT NOT NULL,
		status TEXT NOT NULL,
		created_at INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS state (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		seq INTEGER NOT NULL,
		game TEXT NOT NULL,
		turn_deadline INTEGER,
		draw_offer TEXT,
		rematch_ready TEXT NOT NULL,
		seats_seen TEXT NOT NULL DEFAULT '[]'
	)`,
	`CREATE TABLE IF NOT EXISTS moves (
		seq INTEGER PRIMARY KEY,
		seat TEXT NOT NULL,
		kind TEXT NOT NULL,
		points TEXT NOT NULL,
		captured TEXT NOT NULL,
		at INTEGER NOT NULL
	)`,
	// A table of its own, so a Room made before it existed gets it empty and keeps its schema_version.
	`CREATE TABLE IF NOT EXISTS tallies (
		seat TEXT PRIMARY KEY,
		kings INTEGER NOT NULL DEFAULT 0,
		dams INTEGER NOT NULL DEFAULT 0
	)`,
	// A table of its own, like `tallies`: a Room from before the bank clock gets it empty, which is a full bank for both.
	`CREATE TABLE IF NOT EXISTS clock (
		seat TEXT PRIMARY KEY,
		bank_ms INTEGER NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS deadlines (
		kind TEXT NOT NULL,
		seat TEXT NOT NULL DEFAULT '',
		at INTEGER NOT NULL,
		PRIMARY KEY (kind, seat)
	)`,
	`CREATE TABLE IF NOT EXISTS outbox (
		room_id TEXT PRIMARY KEY,
		summary TEXT NOT NULL,
		attempts INTEGER NOT NULL DEFAULT 0
	)`,
]

/** One row of `tallies`. A seat with no row has made no king and called no DAM. */
const TallyRow = Schema.Struct({ seat: Seat, kings: Schema.Int, dams: Schema.Int })

const NO_STATS: MatchStats = { kings: { A: 0, B: 0 }, dams: { A: 0, B: 0 } }

/** One row of `clock`. */
const BankRow = Schema.Struct({ seat: Seat, bank_ms: Schema.Int })

const attempt = <A>(use: () => A) =>
	Effect.try({
		try: use,
		catch: (error) => new StorageFailed({ message: String(error) }),
	})

export const layerSql = (sql: SqlRunner) => {
	/** `seq` + 1, for a message the Room sends with no game action behind it. Call it inside a transaction. */
	const bumpSeq = () => {
		sql.exec("UPDATE state SET seq = seq + 1 WHERE id = 1")
		return Schema.decodeUnknownSync(Seq)(sql.exec("SELECT seq FROM state WHERE id = 1")[0]?.seq)
	}
	/** One more king or DAM call for the seat. Call it inside a transaction. */
	const tally = (seat: Seat, column: "kings" | "dams") =>
		sql.exec(
			`INSERT INTO tallies (seat, ${column}) VALUES (?, 1)
			ON CONFLICT (seat) DO UPDATE SET ${column} = ${column} + 1`,
			[seat],
		)
	/** The seat to move starts a fresh wait for the still-there ask. Call it inside a transaction. */
	const restartAfk = (askAt: number) => {
		sql.exec("DELETE FROM deadlines WHERE kind = 'afk_answer'")
		sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('afk_ask', '', ?)", [askAt])
	}
	return Layer.succeed(RoomStorage, {
		migrate: attempt(() =>
			sql.transaction(() => {
				TABLES.forEach((ddl) => sql.exec(ddl))
				// shortcut: an old Room ends as `ended` with no summary, outbox or rematch row, so it is never saved, closed or cleaned up; fine while a schema bump only happens in development.
				sql.exec(
					"UPDATE meta SET status = 'ended' WHERE schema_version < ? AND status IN ('waiting', 'playing')",
					[SCHEMA_VERSION],
				)
			}),
		).pipe(Effect.asVoid),
		load: attempt(() => ({
			rows: sql.exec(
				`SELECT m.room_id, m.setup, m.seats, m.first_seat, m.status, m.created_at,
					s.seq, s.game, s.turn_deadline, s.draw_offer, s.rematch_ready, s.seats_seen
				FROM meta m JOIN state s ON s.id = 1`,
			),
			tallies: sql.exec("SELECT seat, kings, dams FROM tallies"),
			clock: sql.exec("SELECT seat, bank_ms FROM clock"),
		})).pipe(
			Effect.flatMap(({ rows, tallies, clock }) =>
				// Our own rows: one that does not decode is a bug, so die.
				rows.length === 0
					? Effect.succeedNone
					: Effect.all([
							Schema.decodeUnknownEffect(RoomRow)(rows[0]),
							Schema.decodeUnknownEffect(Schema.Array(TallyRow))(tallies),
							Schema.decodeUnknownEffect(Schema.Array(BankRow))(clock),
						]).pipe(Effect.orDie, Effect.asSome),
			),
			Effect.map(
				Option.map(([row, tallies, clock]) => ({
					meta: {
						roomId: row.room_id,
						setup: row.setup,
						seats: row.seats,
						firstSeat: row.first_seat,
						status: row.status,
						createdAt: row.created_at,
					},
					state: {
						seq: row.seq,
						game: row.game,
						turnDeadline: row.turn_deadline,
						drawOffer: row.draw_offer,
						rematchReady: row.rematch_ready,
						seatsSeen: row.seats_seen,
						stats: tallies.reduce<MatchStats>(
							(stats, { seat, kings, dams }) => ({
								kings: { ...stats.kings, [seat]: kings },
								dams: { ...stats.dams, [seat]: dams },
							}),
							NO_STATS,
						),
						banks: {
							A: Option.fromUndefinedOr(clock.find((bank) => bank.seat === "A")?.bank_ms),
							B: Option.fromUndefinedOr(clock.find((bank) => bank.seat === "B")?.bank_ms),
						},
					},
				})),
			),
		),
		init: (room) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec(
						"INSERT INTO meta (room_id, schema_version, setup, seats, first_seat, status, created_at) VALUES (?, ?, ?, ?, ?, 'waiting', ?)",
						[
							room.roomId,
							SCHEMA_VERSION,
							Schema.encodeSync(SetupJson)(room.setup),
							Schema.encodeSync(SeatsJson)(room.seats),
							room.firstSeat,
							room.createdAt,
						],
					)
					sql.exec(
						"INSERT INTO state (id, seq, game, turn_deadline, draw_offer, rematch_ready, seats_seen) VALUES (1, 0, ?, NULL, NULL, '[]', '[]')",
						[Schema.encodeSync(GameJson)(room.game)],
					)
					sql.exec("INSERT INTO deadlines (kind, seat, at) VALUES ('start', '', ?)", [
						room.startDeadline,
					])
				}),
			),
		markSeen: (seat, { turnDeadline, afkAt }) =>
			attempt(() =>
				sql.transaction(() => {
					const [row] = sql.exec(
						"SELECT s.seats_seen, m.status FROM state s, meta m WHERE s.id = 1",
					)
					if (row === undefined) {
						throw new Error("markSeen on a Room with no state")
					}
					const seen = Schema.decodeUnknownSync(SeatList)(row.seats_seen)
					if (seen.includes(seat)) {
						return
					}
					const next = [...seen, seat]
					sql.exec("UPDATE state SET seats_seen = ? WHERE id = 1", [
						Schema.encodeSync(SeatList)(next),
					])
					if (next.length === 2 && row.status === "waiting") {
						sql.exec("UPDATE meta SET status = 'playing'")
						sql.exec("UPDATE state SET turn_deadline = ? WHERE id = 1", [turnDeadline])
						sql.exec("DELETE FROM deadlines WHERE kind = 'start'")
						sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('turn', '', ?)", [
							turnDeadline,
						])
						restartAfk(afkAt)
					}
				}),
			),
		commitTurn: ({ seq, seat, game, path, captured, promoted, turnDeadline, bank, afkAt, at }) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec(
						`UPDATE state SET seq = ?, game = ?, turn_deadline = ?,
							draw_offer = CASE WHEN draw_offer = ? THEN draw_offer ELSE NULL END WHERE id = 1`,
						[seq, Schema.encodeSync(GameJson)(game), turnDeadline, seat],
					)
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('turn', '', ?)", [
						turnDeadline,
					])
					sql.exec("INSERT OR REPLACE INTO clock (seat, bank_ms) VALUES (?, ?)", [seat, bank])
					restartAfk(afkAt)
					sql.exec(
						"INSERT INTO moves (seq, seat, kind, points, captured, at) VALUES (?, ?, 'turn', ?, ?, ?)",
						[seq, seat, JSON.stringify(path), JSON.stringify(captured), at],
					)
					if (promoted) {
						tally(seat, "kings")
					}
				}),
			),
		commitDam: ({ seq, seat, game, points, afkAt, at }) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec("UPDATE state SET seq = ?, game = ? WHERE id = 1", [
						seq,
						Schema.encodeSync(GameJson)(game),
					])
					restartAfk(afkAt)
					sql.exec(
						"INSERT INTO moves (seq, seat, kind, points, captured, at) VALUES (?, ?, 'dam', ?, ?, ?)",
						[seq, seat, JSON.stringify(points), JSON.stringify(points), at],
					)
					tally(seat, "dams")
				}),
			),
		setDrawOffer: (seq, by) =>
			attempt(() =>
				sql.exec("UPDATE state SET seq = ?, draw_offer = ? WHERE id = 1", [seq, by]),
			).pipe(Effect.asVoid),
		clearDrawOffer: (seq) =>
			attempt(() =>
				sql.exec("UPDATE state SET seq = ?, draw_offer = NULL WHERE id = 1", [seq]),
			).pipe(Effect.asVoid),
		endMatch: (seq, summary, { rematchAt, outboxAt }) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec("UPDATE meta SET status = 'ended'")
					sql.exec(
						"UPDATE state SET seq = ?, turn_deadline = NULL, draw_offer = NULL WHERE id = 1",
						[seq],
					)
					sql.exec(
						"DELETE FROM deadlines WHERE kind IN ('start', 'turn', 'afk_ask', 'afk_answer', 'reconnect')",
					)
					sql.exec("INSERT INTO outbox (room_id, summary) VALUES (?, ?)", [
						summary.roomId,
						Schema.encodeSync(SummaryJson)(summary),
					])
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('rematch', '', ?)", [
						rematchAt,
					])
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('outbox', '', ?)", [
						outboxAt,
					])
				}),
			),
		outbox: attempt(() => sql.exec("SELECT summary, attempts FROM outbox")).pipe(
			// Our own rows: one that does not decode is a bug, so die.
			Effect.flatMap((rows) =>
				rows.length === 0
					? Effect.succeedNone
					: Schema.decodeUnknownEffect(OutboxRow)(rows[0]).pipe(Effect.orDie, Effect.asSome),
			),
		),
		clearOutbox: attempt(() =>
			sql.transaction(() => {
				sql.exec("DELETE FROM outbox")
				sql.exec("DELETE FROM deadlines WHERE kind = 'outbox'")
			}),
		),
		retryOutbox: (attempts, at) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec("UPDATE outbox SET attempts = ?", [attempts])
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('outbox', '', ?)", [
						at,
					])
				}),
			),
		close: (cleanupAt, releaseAt) =>
			attempt(() =>
				sql.transaction(() => {
					if (sql.exec("SELECT 1 FROM meta WHERE status = 'ended'").length === 0) {
						return
					}
					sql.exec("UPDATE meta SET status = 'closed'")
					sql.exec("UPDATE state SET rematch_ready = '[]' WHERE id = 1")
					sql.exec("DELETE FROM deadlines WHERE kind = 'rematch'")
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('cleanup', '', ?)", [
						cleanupAt,
					])
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('release', '', ?)", [
						releaseAt,
					])
				}),
			),
		markRematchReady: (seat) =>
			attempt(() =>
				sql.transaction(() => {
					const [row] = sql.exec("SELECT rematch_ready FROM state WHERE id = 1")
					if (row === undefined) {
						throw new Error("markRematchReady on a Room with no state")
					}
					const ready = Schema.decodeUnknownSync(SeatList)(row.rematch_ready)
					if (ready.includes(seat)) {
						return ready
					}
					const next = [...ready, seat]
					sql.exec("UPDATE state SET rematch_ready = ? WHERE id = 1", [
						Schema.encodeSync(SeatList)(next),
					])
					return next
				}),
			),
		closeMoved: (cleanupAt) =>
			attempt(() =>
				sql.transaction(() => {
					if (sql.exec("SELECT 1 FROM meta WHERE status = 'ended'").length === 0) {
						return false
					}
					sql.exec("UPDATE meta SET status = 'closed'")
					sql.exec("DELETE FROM deadlines WHERE kind = 'rematch'")
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('cleanup', '', ?)", [
						cleanupAt,
					])
					return true
				}),
			),
		deleteAll: Effect.tryPromise({
			try: () => sql.deleteAll(),
			catch: (error) => new StorageFailed({ message: String(error) }),
		}),
		deadlines: attempt(() => sql.exec("SELECT kind, seat, at FROM deadlines ORDER BY at")).pipe(
			// Our own rows: one that does not decode is a bug, so die.
			Effect.flatMap((rows) =>
				Effect.forEach(rows, (row) => Schema.decodeUnknownEffect(DeadlineRow)(row)).pipe(
					Effect.orDie,
				),
			),
			Effect.map((rows) =>
				rows.map((row): Deadline =>
					row.kind === "reconnect"
						? { kind: "reconnect", seat: row.seat, at: row.at }
						: { kind: row.kind, at: row.at },
				),
			),
		),
		putDeadline: (deadline) =>
			attempt(() =>
				sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES (?, ?, ?)", [
					deadline.kind,
					seatColumn(deadline),
					deadline.at,
				]),
			).pipe(Effect.asVoid),
		dropDeadline: (deadline) =>
			attempt(() =>
				sql.exec("DELETE FROM deadlines WHERE kind = ? AND seat = ?", [
					deadline.kind,
					seatColumn(deadline),
				]),
			).pipe(Effect.asVoid),
		startReconnect: (seat, at) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec("INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('reconnect', ?, ?)", [
						seat,
						at,
					])
					return bumpSeq()
				}),
			),
		clearReconnect: (seat) =>
			attempt(() =>
				sql.transaction(() => {
					const held = sql.exec("SELECT at FROM deadlines WHERE kind = 'reconnect' AND seat = ?", [
						seat,
					])
					if (held.length === 0) {
						return Option.none<number>()
					}
					sql.exec("DELETE FROM deadlines WHERE kind = 'reconnect' AND seat = ?", [seat])
					return Option.some(bumpSeq())
				}),
			),
		askAfk: (answerAt) =>
			attempt(() =>
				sql.transaction(() => {
					sql.exec("DELETE FROM deadlines WHERE kind = 'afk_ask'")
					sql.exec(
						"INSERT OR REPLACE INTO deadlines (kind, seat, at) VALUES ('afk_answer', '', ?)",
						[answerAt],
					)
					return bumpSeq()
				}),
			),
		answerAfk: (askAt) =>
			attempt(() =>
				sql.transaction(() => {
					if (sql.exec("SELECT 1 FROM deadlines WHERE kind = 'afk_answer'").length === 0) {
						return Option.none<number>()
					}
					restartAfk(askAt)
					return Option.some(bumpSeq())
				}),
			),
	})
}
