import type { SessionToken } from "@damdaman/protocol"
import { UserId, Username } from "@damdaman/protocol"
import type { Api } from "@damdaman/protocol"
import { Clock, Effect, Random, Schema } from "effect"
import { Db } from "../services/db.ts"
import type { D1Failed, Params } from "../services/db.ts"
import { relationOf } from "./friends.ts"
import { hashToken, newSessionToken, newUserId } from "./ids.ts"
import { usernameBase, withSuffix } from "./username.ts"

const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_MS = 30 * DAY_MS
/** A session with less than this left is extended on its next request. */
export const SESSION_EXTEND_BELOW_MS = 7 * DAY_MS

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()("NotSignedIn", {}) {}

/** Another user has this username. */
export class UsernameTaken extends Schema.TaggedError<UsernameTaken>()("UsernameTaken", {}) {}

const SessionRow = Schema.Struct({ user_id: UserId, expires_at: Schema.Int })
const ProfileRow = Schema.Struct({
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
})
const MeRow = Schema.Struct({
	display_name: Schema.String,
	avatar_url: Schema.NullOr(Schema.String),
	username: Schema.NullOr(Username),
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

/** `base`, `base2` ... `base5` are tried in order: a common name is taken by a few people, and they read well. */
const SEQUENTIAL_TRIES = 5

/** Every try in all, then a defect. After the sequential ones each try takes a random number as its suffix, so a crowded base such as `player` never costs a long walk of round trips. */
const USERNAME_TRIES = 20

/** The UNIQUE violation of `users.username`, as the `Db` adapters report it. The only unique violation that means "try the next name". */
const isUsernameClash = (error: D1Failed) => error.unique === "users.username"

/**
 * Runs `attempt` with `base`, then `base2` to `base5`, then with a random 4 to 6 digit suffix (trimmed to fit 20
 * characters), while the write is refused because the username is taken. A clash writes nothing (a batch is one
 * transaction), so the next try starts clean. This covers a name that exists and two sign-ups racing for one name: the
 * loser's batch fails and takes the next try. After `USERNAME_TRIES` clashes it dies, so no caller retries it: 15
 * random draws from about a million names all clashing is a bug or an attack, not a busy name. Any other `D1Failed`
 * goes on to the caller.
 */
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

/**
 * Inserts a new user with a username made from `source` (an email's local part or a dev name), and the other
 * statements that belong with it, in one batch ("Rules for writes"). `statements` gets the username that is free.
 */
export const insertUserWithUsername = Effect.fn("auth.insertUserWithUsername")(function* (
	source: string,
	statements: (
		username: string,
	) => ReadonlyArray<{ readonly sql: string; readonly params: Params }>,
) {
	const db = yield* Db
	yield* withFreeUsername(usernameBase(source), (username) => db.batch(statements(username)))
})

/**
 * "Generate a username" for a user who has none: an account that signed in again before usernames existed. A user who
 * has one matches nothing, so this is safe to run for any user.
 */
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

/** "Set a username": the player's choice. A name another user holds is `UsernameTaken`. The same name as the user's own is not a clash. */
export const setUsername = Effect.fn("auth.setUsername")(
	function* (userId: UserId, username: Username) {
		const db = yield* Db
		yield* db.batch([
			{ sql: "UPDATE users SET username = ? WHERE id = ?", params: [username, userId] },
		])
	},
	(effect) => effect.pipe(Effect.catchIf(isUsernameClash, () => Effect.fail(new UsernameTaken()))),
)

/**
 * "Search a user": the user whose username is `username`, any case, never the caller and never a user with no
 * username (NULL equals nothing), with the caller's relation to them. A `username` that is not a `Username` finds nobody, with no read.
 */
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

/**
 * The dev sign-in: a user with no account, and a session, in one batch ("Rules for writes"). The username comes
 * from the dev name. A failed batch writes nothing, so a retry never leaves an orphan user. Returns the token for the cookie.
 */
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

/** "Load me": the profile with the username, for `GET /api/me`. The username is null until the user's next sign-in fills it. */
export const loadMe = Effect.fn("auth.loadMe")(function* (userId: UserId) {
	const db = yield* Db
	const rows = yield* db.query(
		"SELECT display_name, avatar_url, username FROM users WHERE id = ?",
		[userId],
	)
	const row = yield* firstRow(MeRow, rows)
	if (row === undefined) {
		return yield* new NotSignedIn()
	}
	return { name: row.display_name, avatarUrl: row.avatar_url, username: row.username }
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
