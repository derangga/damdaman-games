import { GameState, MatchSetup, RoomId, RoomStatus, Seat, Seq, UserId } from "@damdaman/protocol"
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
}

export type NewRoom = Omit<RoomMeta, "status"> & { readonly game: GameState }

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
		/** `meta` and `state` in one transaction. */
		readonly init: (room: NewRoom) => Effect.Effect<void, StorageFailed>
		/**
		 * Records that the seat connected. When both seats have, a waiting match starts: status `playing` and
		 * `turn_deadline` saved, all in one transaction.
		 */
		readonly markSeen: (seat: Seat, turnDeadline: number) => Effect.Effect<void, StorageFailed>
	}
>()("RoomStorage") {}

/** The two things a SQLite needs to give the Room: run a statement, and run several as one transaction. */
export interface SqlRunner {
	readonly exec: (
		sql: string,
		params?: ReadonlyArray<string | number | null>,
	) => ReadonlyArray<Record<string, unknown>>
	readonly transaction: <A>(run: () => A) => A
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

export const layerSql = (sql: SqlRunner) => {
	const attempt = <A>(use: () => A) =>
		Effect.try({
			try: use,
			catch: (error) => new StorageFailed({ message: String(error) }),
		})
	return Layer.succeed(RoomStorage, {
		migrate: attempt(() =>
			sql.transaction(() => {
				TABLES.forEach((ddl) => sql.exec(ddl))
				// shortcut: an old Room only ends as `ended`, with no summary or outbox row, until the outbox lands.
				sql.exec(
					"UPDATE meta SET status = 'ended' WHERE schema_version < ? AND status IN ('waiting', 'playing')",
					[SCHEMA_VERSION],
				)
			}),
		).pipe(Effect.asVoid),
		load: attempt(() =>
			sql.exec(
				`SELECT m.room_id, m.setup, m.seats, m.first_seat, m.status, m.created_at,
					s.seq, s.game, s.turn_deadline, s.draw_offer, s.rematch_ready, s.seats_seen
				FROM meta m JOIN state s ON s.id = 1`,
			),
		).pipe(
			Effect.flatMap((rows) =>
				// Our own rows: one that does not decode is a bug, so die.
				rows.length === 0
					? Effect.succeedNone
					: Schema.decodeUnknownEffect(RoomRow)(rows[0]).pipe(Effect.orDie, Effect.asSome),
			),
			Effect.map(
				Option.map((row) => ({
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
				}),
			),
		markSeen: (seat, turnDeadline) =>
			attempt(() =>
				sql.transaction(() => {
					const [row] = sql.exec(
						"SELECT s.seats_seen, m.status FROM state s, meta m WHERE s.id = 1",
					)
					if (row === undefined) throw new Error("markSeen on a Room with no state")
					const seen = Schema.decodeUnknownSync(SeatList)(row.seats_seen)
					if (seen.includes(seat)) return
					const next = [...seen, seat]
					sql.exec("UPDATE state SET seats_seen = ? WHERE id = 1", [
						Schema.encodeSync(SeatList)(next),
					])
					if (next.length === 2 && row.status === "waiting") {
						sql.exec("UPDATE meta SET status = 'playing'")
						sql.exec("UPDATE state SET turn_deadline = ? WHERE id = 1", [turnDeadline])
					}
				}),
			),
	})
}
