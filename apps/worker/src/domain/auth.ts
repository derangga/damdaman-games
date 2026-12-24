import type { SessionToken } from "@damdaman/protocol"
import { Title, UserId, Username } from "@damdaman/protocol"
import type { Api } from "@damdaman/protocol"
import { Clock, Effect, Random, Schema } from "effect"
import { Db } from "../services/db.ts"
import type { D1Failed, Params } from "../services/db.ts"
import { relationOf } from "./friends.ts"
import { hashToken, newSessionToken, newUserId } from "./ids.ts"
import { usernameBase, withSuffix } from "./username.ts"

const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_MS = 30 * DAY_MS
export const SESSION_EXTEND_BELOW_MS = 7 * DAY_MS

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()("NotSignedIn", {}) {}

export class UsernameTaken extends Schema.TaggedError<UsernameTaken>()("UsernameTaken", {}) {}

const SessionRow = Schema.Struct({ user_id: UserId, expires_at: Schema.Int })
const ProfileRow = Schema.Struct({
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
	title: Schema.NullOr(Title),
})
const MeRow = Schema.Struct({
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
	username: Schema.NullOr(Username),
	rated: Schema.Literals([0, 1]),
	title: Schema.NullOr(Title),
})
const UserCardRow = Schema.Struct({
	id: UserId,
	display_name: Schema.String,
	username: Username,
	avatar_url: Schema.NullOr(Schema.String),
})
const ProviderRow = Schema.Struct({ provider: Schema.Literals(["google", "github"]) })

// D1 rows are our own data, so a row that does not decode is a bug: die.
export const firstRow = <S extends Schema.Constraint>(schema: S, rows: ReadonlyArray<unknown>) =>
	rows.length === 0
		? Effect.succeed(undefined)
		: Schema.decodeUnknownEffect(schema)(rows[0]).pipe(Effect.orDie)

const SEQUENTIAL_TRIES = 5

/** After the sequential tries the suffix is random, so a crowded base such as `player` stays cheap. */
const USERNAME_TRIES = 20

const isUsernameClash = (error: D1Failed) => error.unique === "users.username"

/** A clash writes nothing, because a batch is one transaction. This also covers two sign-ups racing for a name. */
const withFreeUsername = <A, R>(
	base: string,
	attempt: (username: string) => Effect.Effect<A, D1Failed, R>,
) => {
	const nameFor = (n: number) =>
		n <= SEQUENTIAL_TRIES
			? Effect.succeed(withSuffix(base, n))
			: Random.nextIntBetween(1000, 999_999).pipe(Effect.map((suffix) => withSuffix(base, suffix)))
	const from = (n: number): Effect.Effect<A, D1Failed, R> =>
		n > USERNAME_TRIES
			? Effect.die(new Error(`No free username for ${base} in ${USERNAME_TRIES} tries`))
			: nameFor(n).pipe(
					Effect.flatMap(attempt),
					Effect.catchIf(isUsernameClash, () => from(n + 1)),
				)
	return from(1)
}

export const insertUserWithUsername = Effect.fn("auth.insertUserWithUsername")(function* (
	source: string,
	statements: (
		username: string,
	) => ReadonlyArray<{ readonly sql: string; readonly params: Params }>,
) {
	const db = yield* Db
	yield* withFreeUsername(usernameBase(source), (username) => db.batch(statements(username)))
})

/** For accounts made before usernames existed. Safe to run for any user. */
export const fillUsername = Effect.fn("auth.fillUsername")(function* (
	userId: UserId,
	source: string,
) {
	const db = yield* Db
	yield* withFreeUsername(usernameBase(source), (username) =>
		db.batch([
			{
				sql: "UPDATE users SET username = ? WHERE id = ? AND username IS NULL",
				params: [username, userId],
			},
		]),
	)
})

export const setUsername = Effect.fn("auth.setUsername")(
	function* (userId: UserId, username: Username) {
		const db = yield* Db
		yield* db.batch([
			{ sql: "UPDATE users SET username = ? WHERE id = ?", params: [username, userId] },
		])
	},
	(effect) => effect.pipe(Effect.catchIf(isUsernameClash, () => Effect.fail(new UsernameTaken()))),
)

export const searchUser = Effect.fn("auth.searchUser")(function* (callerId: UserId, input: string) {
	const username = input.toLowerCase()
	if (!Schema.is(Username)(username)) {
		return null
	}
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT id, display_name, username, avatar_url FROM users WHERE username = ? AND id <> ?",
		[username, callerId],
	)
	const row = yield* firstRow(UserCardRow, rows)
	return row === undefined
		? null
		: ({
				userId: row.id,
				name: row.display_name,
				username: row.username,
				avatarUrl: row.avatar_url,
				relation: yield* relationOf(callerId, row.id),
			} satisfies Api.SearchHit)
})

export const createUserWithSession = Effect.fn("auth.createUserWithSession")(function* (
	displayName: string,
) {
	const userId = yield* newUserId
	const token = yield* newSessionToken
	const now = yield* Clock.currentTimeMillis
	const tokenHash = yield* hashToken(token)
	yield* insertUserWithUsername(displayName, (username) => [
		{
			sql: "INSERT INTO users (id, display_name, avatar_url, username, created_at) VALUES (?, ?, NULL, ?, ?)",
			params: [userId, displayName, username, now],
		},
		{
			sql: "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
			params: [tokenHash, userId, now + SESSION_MS, now],
		},
	])
	return { userId, token }
})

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

/** Best effort. Returns false if the row is gone, so the caller must not refresh the cookie. */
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

export const deleteSession = Effect.fn("auth.deleteSession")(function* (token: SessionToken) {
	const db = yield* Db
	yield* db.batch([
		{ sql: "DELETE FROM sessions WHERE token_hash = ?", params: [yield* hashToken(token)] },
	])
})

export const deleteUserSessions = Effect.fn("auth.deleteUserSessions")(function* (userId: UserId) {
	const db = yield* Db
	yield* db.batch([{ sql: "DELETE FROM sessions WHERE user_id = ?", params: [userId] }])
})

/** `ON DELETE CASCADE` removes the user's `accounts`, `sessions`, `match_players` and `ratings` rows. `matches` stay. */
export const deleteUser = Effect.fn("auth.deleteUser")(function* (userId: UserId) {
	const db = yield* Db
	yield* db.batch([{ sql: "DELETE FROM users WHERE id = ?", params: [userId] }])
})

export const deleteExpiredSessions = Effect.fn("auth.deleteExpiredSessions")(function* () {
	const db = yield* Db
	const now = yield* Clock.currentTimeMillis
	yield* db.batch([{ sql: "DELETE FROM sessions WHERE expires_at < ?", params: [now] }])
})

export const loadProfile = Effect.fn("auth.loadProfile")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* db.query("SELECT display_name, avatar_url, title FROM users WHERE id = ?", [
		userId,
	])
	const row = yield* firstRow(ProfileRow, rows)
	if (row === undefined) {
		return yield* new NotSignedIn()
	}
	const profile = { name: row.display_name, avatarUrl: row.avatar_url }
	return row.title === null ? profile : { ...profile, title: row.title }
})

export const loadMe = Effect.fn("auth.loadMe")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT display_name, avatar_url, username, title, EXISTS (SELECT 1 FROM ratings WHERE user_id = users.id) AS rated FROM users WHERE id = ?",
		[userId],
	)
	const row = yield* firstRow(MeRow, rows)
	if (row === undefined) {
		return yield* new NotSignedIn()
	}
	return {
		name: row.display_name,
		avatarUrl: row.avatar_url,
		username: row.username,
		rated: row.rated === 1,
		title: row.title,
	}
})

export const loadProvider = Effect.fn("auth.loadProvider")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT provider FROM accounts WHERE user_id = ? ORDER BY created_at LIMIT 1",
		[userId],
	)
	return (yield* firstRow(ProviderRow, rows))?.provider ?? null
})
