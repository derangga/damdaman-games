import type { SessionToken } from "@damdaman/protocol"
import { UserId } from "@damdaman/protocol"
import { Clock, Effect, Schema } from "effect"
import { Db } from "../services/db.ts"
import { hashToken, newSessionToken, newUserId } from "./ids.ts"

export const SESSION_MS = 30 * 24 * 60 * 60 * 1000

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()("NotSignedIn", {}) {}

const SessionRow = Schema.Struct({ user_id: UserId, expires_at: Schema.Int })
const ProfileRow = Schema.Struct({
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
})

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

/** "Find a session": the user, if the token's hash is stored and has not expired. */
export const findSession = Effect.fn("auth.findSession")(function* (token: SessionToken) {
	const db = yield* Db
	const now = yield* Clock.currentTimeMillis
	const rows = yield* db.query("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?", [
		yield* hashToken(token),
	])
	const row = yield* firstRow(SessionRow, rows)
	if (row === undefined || row.expires_at <= now) {
		return yield* new NotSignedIn()
	}
	return row.user_id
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
