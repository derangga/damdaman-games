import type { SessionToken } from "@damdaman/protocol"
import { UserId } from "@damdaman/protocol"
import { Clock, Effect, Schema } from "effect"
import { Db } from "../services/db.ts"
import { hashToken, newSessionToken, newUserId } from "./ids.ts"

const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_MS = 30 * DAY_MS
/** A session with less than this left is extended on its next request. */
export const SESSION_EXTEND_BELOW_MS = 7 * DAY_MS

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()("NotSignedIn", {}) {}

const SessionRow = Schema.Struct({ user_id: UserId, expires_at: Schema.Int })
const ProfileRow = Schema.Struct({
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
})
const ProviderRow = Schema.Struct({ provider: Schema.Literals(["google", "github"]) })

// D1 rows are our own data, so a row that does not decode is a bug: die.
export const firstRow = <S extends Schema.Constraint>(schema: S, rows: ReadonlyArray<unknown>) =>
	rows.length === 0
		? Effect.succeed(undefined)
		: Schema.decodeUnknownEffect(schema)(rows[0]).pipe(Effect.orDie)

/**
 * The dev sign-in: a user with no account, and a session, in one batch ("Rules for writes").
 * A failed batch writes nothing, so a retry never leaves an orphan user. Returns the token for the cookie.
 */
export const createUserWithSession = Effect.fn("auth.createUserWithSession")(function* (
	displayName: string,
) {
	const db = yield* Db
	const userId = yield* newUserId
	const token = yield* newSessionToken
	const now = yield* Clock.currentTimeMillis
	yield* db.batch([
		{
			sql: "INSERT INTO users (id, display_name, avatar_url, created_at) VALUES (?, ?, NULL, ?)",
			params: [userId, displayName, now],
		},
		{
			sql: "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
			params: [yield* hashToken(token), userId, now + SESSION_MS, now],
		},
	])
	return { userId, token }
})

/** A session for a user who signed in with a provider. Returns the token for the cookie; D1 keeps only its hash. */
export const createSession = Effect.fn("auth.createSession")(function* (userId: UserId) {
	const db = yield* Db
	const token = yield* newSessionToken
	const now = yield* Clock.currentTimeMillis
	yield* db.batch([
		{
			sql: "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
			params: [yield* hashToken(token), userId, now + SESSION_MS, now],
		},
	])
	return token
})

/**
 * "Extend a session". Best effort: the session is still valid, so a failed write is logged and the player stays
 * signed in. The next request tries again. Returns whether the row moved: a row that sign-out deleted or that expired
 * since the lookup matches nothing, so the caller must not refresh the cookie.
 */
const extendSession = Effect.fn("auth.extendSession")(
	function* (tokenHash: string, now: number) {
		const db = yield* Db
		const moved = yield* db.query(
			"UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at > ? RETURNING token_hash",
			[now + SESSION_MS, tokenHash, now],
		)
		return moved.length > 0
	},
	Effect.catchTag("D1Failed", (error) =>
		Effect.logWarning("auth.extendSession", error).pipe(Effect.as(false)),
	),
)

/**
 * "Find a session": the user, if the token's hash is stored and has not expired. The row is the authority, so an
 * expired row fails here even before the daily cleanup deletes it. `extended` says the expiry moved, so the caller can
 * refresh the cookie to match.
 */
export const findSession = Effect.fn("auth.findSession")(function* (token: SessionToken) {
	const db = yield* Db
	const now = yield* Clock.currentTimeMillis
	const tokenHash = yield* hashToken(token)
	const rows = yield* db.query("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?", [
		tokenHash,
	])
	const row = yield* firstRow(SessionRow, rows)
	if (row === undefined || row.expires_at <= now) {
		return yield* new NotSignedIn()
	}
	const extended =
		row.expires_at - now < SESSION_EXTEND_BELOW_MS && (yield* extendSession(tokenHash, now))
	return { userId: row.user_id, extended }
})

/** "Delete a session": sign-out. Deleting a row that is not there is not an error. */
export const deleteSession = Effect.fn("auth.deleteSession")(function* (token: SessionToken) {
	const db = yield* Db
	yield* db.batch([
		{ sql: "DELETE FROM sessions WHERE token_hash = ?", params: [yield* hashToken(token)] },
	])
})

/** "Delete account", step one: every session of the user, so no tab can open a new socket. Deleting rows that are not there is not an error. */
export const deleteUserSessions = Effect.fn("auth.deleteUserSessions")(function* (userId: UserId) {
	const db = yield* Db
	yield* db.batch([{ sql: "DELETE FROM sessions WHERE user_id = ?", params: [userId] }])
})

/** "Delete account", last step: the `users` row. `ON DELETE CASCADE` removes the user's `accounts`, `sessions` and `match_players` rows; `matches` stay. */
export const deleteUser = Effect.fn("auth.deleteUser")(function* (userId: UserId) {
	const db = yield* Db
	yield* db.batch([{ sql: "DELETE FROM users WHERE id = ?", params: [userId] }])
})

/** "Delete expired sessions": the daily cron. `findSession` already refuses these rows, so this only frees space. */
export const deleteExpiredSessions = Effect.fn("auth.deleteExpiredSessions")(function* () {
	const db = yield* Db
	const now = yield* Clock.currentTimeMillis
	yield* db.batch([{ sql: "DELETE FROM sessions WHERE expires_at < ?", params: [now] }])
})

/** "Load a profile". */
export const loadProfile = Effect.fn("auth.loadProfile")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* db.query("SELECT display_name, avatar_url FROM users WHERE id = ?", [userId])
	const row = yield* firstRow(ProfileRow, rows)
	if (row === undefined) {
		return yield* new NotSignedIn()
	}
	return { name: row.display_name, avatarUrl: row.avatar_url }
})

/** "Load a sign-in provider": for the account card only. A dev user has no account row, so null. With two linked providers the older one shows. */
export const loadProvider = Effect.fn("auth.loadProvider")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT provider FROM accounts WHERE user_id = ? ORDER BY created_at LIMIT 1",
		[userId],
	)
	return (yield* firstRow(ProviderRow, rows))?.provider ?? null
})
