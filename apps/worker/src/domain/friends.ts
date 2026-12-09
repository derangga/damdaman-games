import { HistoryFilter, UserId, Username } from "@damdaman/protocol"
import type { Api, HistoryTotals } from "@damdaman/protocol"
import { Clock, Effect, Schema } from "effect"
import { Db } from "../services/db.ts"
import { loadTotals } from "../services/history.ts"
import { firstRow } from "./auth.ts"

/** "Friendships": a soft cap of this many friends. It is checked by a count before the write, so writes that run in parallel can pass it: by as many as the send rate limit and the pending requests allow. */
export const MAX_FRIENDS = 200
/** A soft cap of this many requests a player has sent and nobody answered, checked the same way. */
export const MAX_OUTGOING = 50

/** A request to accept that is not there, or a player who does not exist, or the caller. */
export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {}) {}

/** The two players are friends already. */
export class AlreadyFriends extends Schema.TaggedError<AlreadyFriends>()("AlreadyFriends", {}) {}

/** A cap of `MAX_FRIENDS` or `MAX_OUTGOING` would be passed. */
export class FriendLimit extends Schema.TaggedError<FriendLimit>()("FriendLimit", {}) {}

/** The stats of a player who is not a friend. */
export class NotFriends extends Schema.TaggedError<NotFriends>()("NotFriends", {}) {}

const State = Schema.Literals(["outgoing", "incoming", "friends"])
const ListRow = Schema.Struct({
	state: State,
	id: UserId,
	display_name: Schema.String,
	username: Username,
	avatar_url: Schema.NullOr(Schema.String),
})
const StateRow = Schema.Struct({ state: State })
const CountRow = Schema.Struct({ n: Schema.Int })
const OutcomeRow = Schema.Struct({ outcome: HistoryFilter, n: Schema.Int })

/**
 * Every friendship is two rows, one for each side, always written in one batch: `me` sees `outgoing` where the other
 * sees `incoming`, and both see `friends` once it is accepted.
 */

/** The caller's relation to `other`: the state of the caller's own row, or `none`. */
export const relationOf = Effect.fn("friends.relationOf")(function* (me: UserId, other: UserId) {
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT state FROM friendships WHERE user_id = ? AND friend_id = ?",
		[me, other],
	)
	return (yield* firstRow(StateRow, rows))?.state ?? "none"
})

const count = Effect.fn("friends.count")(function* (userId: UserId, state: "outgoing" | "friends") {
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT COUNT(*) AS n FROM friendships WHERE user_id = ? AND state = ?",
		[userId, state],
	)
	return (yield* firstRow(CountRow, rows))?.n ?? 0
})

/**
 * "List friends": the caller's friends and both kinds of request, by name. A user with no username (one who has not
 * signed in since usernames began) is left out, as the search leaves them out.
 */
export const listFriends = Effect.fn("friends.listFriends")(function* (me: UserId) {
	const db = yield* Db
	const rows = yield* Schema.decodeUnknownEffect(Schema.Array(ListRow))(
		yield* db.query(
			`SELECT f.state, u.id, u.display_name, u.username, u.avatar_url
			FROM friendships f JOIN users u ON u.id = f.friend_id
			WHERE f.user_id = ? AND u.username IS NOT NULL
			ORDER BY u.display_name COLLATE NOCASE, u.id`,
			[me],
		),
	).pipe(Effect.orDie)
	const of = (state: typeof State.Type) =>
		rows
			.filter((row) => row.state === state)
			.map(
				(row) =>
					({
						userId: row.id,
						name: row.display_name,
						username: row.username,
						avatarUrl: row.avatar_url,
					}) satisfies Api.FriendCard,
			)
	return { friends: of("friends"), incoming: of("incoming"), outgoing: of("outgoing") }
})

/**
 * The two updates of an accept, exact about the state of each side: the caller's row must be `incoming` and the other
 * side's `outgoing`. The check before the batch is not atomic with it, so these rows must match together or not at all.
 * Without that, a request the other player cancelled and the caller then sent anew would be accepted by a stale accept.
 */
export const acceptStatements = (me: UserId, other: UserId) => [
	{
		sql: "UPDATE friendships SET state = 'friends' WHERE user_id = ? AND friend_id = ? AND state = 'incoming'",
		params: [me, other],
	},
	{
		sql: "UPDATE friendships SET state = 'friends' WHERE user_id = ? AND friend_id = ? AND state = 'outgoing'",
		params: [other, me],
	},
]

/**
 * "Accept a request": the caller's row must be `incoming`, and both sides must have room for one more friend. Both
 * rows turn `friends` in one batch. Returns true: something changed.
 */
export const acceptRequest = Effect.fn("friends.acceptRequest")(function* (
	me: UserId,
	other: UserId,
) {
	if ((yield* relationOf(me, other)) !== "incoming") {
		return yield* new NotFound()
	}
	if (
		(yield* count(me, "friends")) >= MAX_FRIENDS ||
		(yield* count(other, "friends")) >= MAX_FRIENDS
	) {
		return yield* new FriendLimit()
	}
	const db = yield* Db
	yield* db.batch(acceptStatements(me, other))
	return true
})

/**
 * "Send a request" to `other`. Returns whether something changed, so the caller knows to tell `other`. A player who does not
 * exist, or the caller, is `NotFound`. A friend is `AlreadyFriends`. A request the caller already sent changes nothing, and
 * counts against no cap. A request `other` sent is accepted. Otherwise both caps are checked before the batch.
 */
export const sendRequest = Effect.fn("friends.sendRequest")(function* (me: UserId, other: UserId) {
	const db = yield* Db
	if (me === other) {
		return yield* new NotFound()
	}
	const exists = yield* db.query("SELECT 1 AS found FROM users WHERE id = ?", [other])
	if (exists.length === 0) {
		return yield* new NotFound()
	}
	const relation = yield* relationOf(me, other)
	if (relation === "friends") {
		return yield* new AlreadyFriends()
	}
	if (relation === "outgoing") {
		return false
	}
	if (relation === "incoming") {
		return yield* acceptRequest(me, other)
	}
	if (
		(yield* count(me, "outgoing")) >= MAX_OUTGOING ||
		(yield* count(me, "friends")) >= MAX_FRIENDS
	) {
		return yield* new FriendLimit()
	}
	const now = yield* Clock.currentTimeMillis
	const insert =
		"INSERT INTO friendships (user_id, friend_id, state, created_at) VALUES (?, ?, ?, ?)"
	yield* db.batch([
		{ sql: insert, params: [me, other, "outgoing", now] },
		{ sql: insert, params: [other, me, "incoming", now] },
	])
	return true
})

/** Deletes both rows of the pair that are in one of `states`. Returns whether the caller's row was in one, so a no-op tells nobody. */
const deletePair = Effect.fn("friends.deletePair")(function* (
	me: UserId,
	other: UserId,
	states: ReadonlyArray<typeof State.Type>,
) {
	const relation = yield* relationOf(me, other)
	if (relation === "none" || !states.includes(relation)) {
		return false
	}
	const db = yield* Db
	const marks = states.map(() => "?").join(", ")
	const remove = `DELETE FROM friendships WHERE user_id = ? AND friend_id = ? AND state IN (${marks})`
	yield* db.batch([
		{ sql: remove, params: [me, other, ...states] },
		{ sql: remove, params: [other, me, ...states] },
	])
	return true
})

/** "Decline or cancel a request": a request the caller got or sent. A friend stays. */
export const deleteRequest = (me: UserId, other: UserId) =>
	deletePair(me, other, ["incoming", "outgoing"])

/** "Remove a friend". A pending request stays. */
export const removeFriend = (me: UserId, other: UserId) => deletePair(me, other, ["friends"])

/**
 * "Friend stats": `overall` is the friend's own record, and `headToHead` the caller's record in the matches both played.
 * Aborted matches are in neither. Not friends is `NotFriends`.
 */
export const friendStats = Effect.fn("friends.friendStats")(function* (me: UserId, other: UserId) {
	if ((yield* relationOf(me, other)) !== "friends") {
		return yield* new NotFriends()
	}
	const db = yield* Db
	const overall = yield* loadTotals(other)
	const rows = yield* Schema.decodeUnknownEffect(Schema.Array(OutcomeRow))(
		yield* db.query(
			`SELECT mine.outcome, COUNT(*) AS n
			FROM match_players mine JOIN match_players theirs ON theirs.room_id = mine.room_id
			WHERE mine.user_id = ? AND theirs.user_id = ? AND mine.outcome != 'aborted'
			GROUP BY mine.outcome`,
			[me, other],
		),
	).pipe(Effect.orDie)
	const of = (outcome: typeof HistoryFilter.Type) =>
		rows.find((row) => row.outcome === outcome)?.n ?? 0
	return {
		overall,
		headToHead: { win: of("win"), loss: of("loss"), draw: of("draw") } satisfies HistoryTotals,
	}
})
