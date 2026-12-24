# Database design: Dam-daman

Dam-daman keeps data in two kinds of store:

- D1 holds data that lives longer than one match: users, sign-in accounts, sessions, ratings, titles and finished matches.
- Each Durable Object holds its own live state in its own SQLite storage. The Room holds the match, the User object holds status and invites, and the Matchmaker holds the waiting list.

This doc gives every table, the queries that use it, how the data changes over time, and how migrations run. [The system design](system-design.md) explains which object owns which state.

## Where data lives

```mermaid
flowchart LR
  subgraph D1["D1: lasting data"]
    users
    accounts
    sessions
    friendships
    ratings
    achievements
    matches
    match_players
  end
  subgraph Room["Room object: one match"]
    meta
    state
    moves
    tallies
    clock
    deadlines
    outbox
  end
  subgraph User["User object: one user"]
    status
    invitesOut
    invitesIn
    profile
  end
  subgraph MM["Matchmaker object: one queue"]
    waiting
  end
  outbox -- "match summary when the match ends" --> matches
  users -. "name and avatar, copied at sign-in" .-> profile
```

The rule for picking a store: data that must outlive a match, or that other users query, goes to D1. Data that only one object reads and writes stays in that object's storage. A move never touches D1.

## D1

### Tables

```mermaid
erDiagram
  users ||--o{ accounts : "signs in with"
  users ||--o{ sessions : has
  users ||--o{ friendships : "has two rows per pair"
  users ||--o| ratings : "rates once"
  users ||--o{ achievements : "has earned"
  users ||--o{ match_players : plays
  matches ||--|{ match_players : has
  users {
    TEXT id PK
    TEXT display_name
    TEXT avatar_url
    TEXT username UK
    TEXT title
    INTEGER created_at
  }
  accounts {
    TEXT provider PK
    TEXT provider_user_id PK
    TEXT user_id FK
    TEXT email
    INTEGER created_at
  }
  sessions {
    TEXT token_hash PK
    TEXT user_id FK
    INTEGER expires_at
    INTEGER created_at
  }
  friendships {
    TEXT user_id PK
    TEXT friend_id PK
    TEXT state
    INTEGER created_at
  }
  ratings {
    TEXT user_id PK
    INTEGER stars
    TEXT feedback
    INTEGER created_at
  }
  achievements {
    TEXT user_id PK
    TEXT title PK
    INTEGER unlocked_at
  }
  matches {
    TEXT room_id PK
    INTEGER mode
    TEXT preset
    TEXT rules
    TEXT first_seat
    TEXT result
    TEXT winner_seat
    TEXT reason
    INTEGER turns
    INTEGER started_at
    INTEGER ended_at
  }
  match_players {
    TEXT room_id PK
    TEXT user_id PK
    TEXT seat
    TEXT outcome
    INTEGER ended_at
  }
```

| Table           | One row is                                          | Written by                                                                        | Read by                                                      |
| --------------- | --------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `users`         | A player                                            | Worker, at the first sign-in                                                      | Worker, for the lobby and the User object's profile          |
| `accounts`      | One sign-in method for a user, such as GitHub       | Worker, at sign-in                                                                | Worker, at sign-in                                           |
| `sessions`      | One signed-in browser                               | Worker, at sign-in, sign-out and account deletion                                 | Worker, on every request and socket upgrade                  |
| `friendships`   | One player's side of a friend request or friendship | Worker, on each friends write                                                     | Worker, for the friend list, search and stats                |
| `ratings`       | A player's one rating of the game                   | Worker, on `POST /api/rating`                                                     | Worker, for `rated` in `GET /api/me`                         |
| `achievements`  | One title a player has earned                       | Room, when the match ends; Worker, for the computer titles and on the titles list | Worker, for the titles list and the check before wearing one |
| `matches`       | One finished match                                  | Room, when the match ends                                                         | Worker, for history                                          |
| `match_players` | One player's part in one finished match             | Room, when the match ends                                                         | Worker, for history                                          |

One user can link both Google and GitHub, so `accounts` is a separate table. The schema allows it from the start, even though linking a second provider comes later.

`match_players` exists so that history can find a user's matches with one index, whichever seat they played.

### Migration `0001_init.sql`

All times are epoch milliseconds in `INTEGER` columns. All IDs are `TEXT`.

```sql
CREATE TABLE users (
	id TEXT PRIMARY KEY,
	display_name TEXT NOT NULL,
	avatar_url TEXT,
	created_at INTEGER NOT NULL
);

CREATE TABLE accounts (
	provider TEXT NOT NULL CHECK (provider IN ('google', 'github')),
	provider_user_id TEXT NOT NULL,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	email TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (provider, provider_user_id)
);

CREATE INDEX accounts_by_user ON accounts(user_id);

CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);

CREATE INDEX sessions_by_user ON sessions(user_id);
CREATE INDEX sessions_by_expiry ON sessions(expires_at);

CREATE TABLE matches (
	room_id TEXT PRIMARY KEY,
	mode INTEGER NOT NULL CHECK (mode IN (10, 16)),
	preset TEXT NOT NULL CHECK (preset IN ('klasik', 'wajib-makan', 'raja-terbang', 'custom')),
	rules TEXT NOT NULL,                 -- RulesConfig as JSON
	first_seat TEXT NOT NULL CHECK (first_seat IN ('A', 'B')),
	result TEXT NOT NULL CHECK (result IN ('win', 'draw', 'aborted')),
	winner_seat TEXT CHECK (winner_seat IN ('A', 'B')),
	reason TEXT,                         -- WinReason or DrawReason
	turns INTEGER NOT NULL,
	started_at INTEGER NOT NULL,
	ended_at INTEGER NOT NULL
);

CREATE TABLE match_players (
	room_id TEXT NOT NULL REFERENCES matches(room_id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	seat TEXT NOT NULL CHECK (seat IN ('A', 'B')),
	outcome TEXT NOT NULL CHECK (outcome IN ('win', 'loss', 'draw', 'aborted')),
	ended_at INTEGER NOT NULL,
	PRIMARY KEY (room_id, user_id)
);

CREATE INDEX match_players_by_user ON match_players(user_id, ended_at DESC);
```

`match_players.ended_at` copies `matches.ended_at`. The copy lets the history query sort with the index alone, without reading `matches` first.

### Migration `0002_friends.sql`: the username and the friendships

```sql
ALTER TABLE users ADD COLUMN username TEXT;

CREATE UNIQUE INDEX users_by_username ON users(username);
```

The column is nullable: `ALTER TABLE` cannot add a `NOT NULL` column without a default, and the rows that exist have no name yet. A user with no username gets one at the next sign-in. SQLite lets a unique index hold many `NULL`s, so the users still waiting for a name do not clash.

A username matches `^[a-z0-9_]{3,20}$` and is always stored in lowercase, so the unique index is also a case-insensitive match. One schema, `Username` in `packages/protocol`, checks the format for the generator, `PATCH /api/me/username` and the Settings field.

Generation runs only when the `users` row is inserted, and for a found account whose `username` is `NULL`. It never runs when an account is linked to a signed-in user.

1. Take the local part of the email (everything before the last `@`). A dev sign-in takes the dev name.
2. Lowercase it and drop every character outside `[a-z0-9_]`.
3. Cut it to 20 characters. A result shorter than 3 characters becomes `player`.
4. Try the name. If the unique index refuses it, try `name2` to `name5`, then a random 4 to 6 digit suffix (`name483920`), up to 20 tries in all, and then give up with a defect. The random suffixes keep a crowded base such as `player` (the fallback for every short or non-Latin local part) from costing a long walk of round trips. The base is trimmed so that the suffixed name still fits 20 characters.

The retry is also what settles two sign-ups racing for one name: both insert, the unique index lets one batch commit, and the loser's batch writes nothing and takes the next suffix. Both `Db` adapters tell a UNIQUE violation apart from other failures: `D1Failed.unique` holds the constraint as D1 and SQLite name it (`users.username`). Only `users.username` means "try the next name". A violation of another key, such as the `accounts` primary key when two callbacks race, stays an ordinary `D1Failed` and the sign-in retries it.

A friend request and a friendship share one table, `friendships`, and the same file holds both parts of the friends epic:

```sql
CREATE TABLE friendships (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	state TEXT NOT NULL CHECK (state IN ('outgoing', 'incoming', 'friends')),
	created_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, friend_id)
);

CREATE INDEX friendships_by_friend ON friendships(friend_id);
```

Each pair has two rows, one from each side: `(a, b, 'outgoing')` and `(b, a, 'incoming')` for a request a sent, and `(a, b, 'friends')` with `(b, a, 'friends')` once b accepts. Both rows are always written, updated and deleted in one `batch`, so a pair never has one row. The primary key serves every read of a user's own rows, because each query starts with `user_id = ?`. `friendships_by_friend` exists only for the account-deletion cascade: SQLite removes the rows that name the deleted user as `friend_id`, and without the index that is a read of the whole table. The caps are 200 friends and 50 outgoing requests for a player, and the Worker checks them with a count before the batch. The caps are soft: writes that run in parallel can pass them, by as many as the send rate limit and the requests already pending allow. An accept updates the caller's row only while it is `incoming` and the other side's only while it is `outgoing`, so a stale accept after a cancel and a new request the other way changes nothing. A player may not have a row to themselves: the Worker answers `NotFound` before it writes.

### Migration `0003_ratings.sql`: the ratings

```sql
CREATE TABLE ratings (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
	feedback TEXT CHECK (feedback IS NULL OR length(feedback) <= 500),
	created_at INTEGER NOT NULL
);
```

Each player has at most one row, and it is never changed: the primary key refuses a second insert, and the Worker reads that refusal (`D1Failed.unique` is `ratings.user_id`) as `AlreadyRated`. A retry after an insert that committed but whose answer was lost therefore ends as `AlreadyRated`, and the client takes that as a success. No rate limit is needed, because the key allows one successful write for each user.

The schema trims the feedback, and the Worker stores an empty one as `NULL`. SQLite's `length` counts code points and the schema counts UTF-16 units, so the `CHECK` never refuses what the schema let through.

To read the ratings, run `wrangler d1 execute <db> --remote --command "SELECT * FROM ratings"`. Alchemy names the database from the stack, the stage and the resource id `DB` (`apps/worker/src/database.ts`), so find `<db>` with `wrangler d1 list`.

### Migration `0004_titles.sql`: the titles

```sql
CREATE TABLE achievements (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	unlocked_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, title)
);

ALTER TABLE users ADD COLUMN title TEXT;
```

A row in `achievements` is a title the player has earned, and it is never taken away. `users.title` is the one they wear, or `NULL`. Neither column has a `CHECK`: SQLite cannot change one without a rebuild of the table, so every new title would need a rebuild. The `Title` schema in `packages/protocol` checks the values instead.

One statement (`apps/worker/src/domain/titles.ts`) unlocks the online titles by counting the player's saved matches. It keeps no counters, and `INSERT OR IGNORE` makes a repeat harmless. It runs for the winner in the batch that saves the match, and again when the player lists their titles, so matches from before the table existed count too. A win counts only after 10 turns. D1 refuses a compound `SELECT` of more than 5 terms, and the SQLite in the unit tests does not, so the statement reads the titles from a JSON list. `e2e/titles.e2e.ts` runs it on D1.

### Queries

Every query the app runs is listed here, with the index it uses. A new query needs a row in this table and, if no index fits, a new migration.

| Query                     | When                                                  | SQL shape                                                                                                                                                                                | Index                                |
| ------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Find a session            | Every request and socket upgrade                      | `SELECT user_id, expires_at FROM sessions WHERE token_hash = ?`                                                                                                                          | Primary key                          |
| Extend a session          | When fewer than 7 days are left                       | `UPDATE sessions SET expires_at = ? WHERE token_hash = ?`                                                                                                                                | Primary key                          |
| Find an account           | Sign-in                                               | `SELECT a.user_id, u.username FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.provider = ? AND a.provider_user_id = ?`                                                          | Primary key                          |
| Create a user and account | First sign-in                                         | Two `INSERT`s in one `batch`; the `users` row carries the generated `username`. A UNIQUE clash on it retries with the next name                                                          |                                      |
| Create a dev user         | Dev sign-in, local only                               | `INSERT INTO users ...` with a `username` and the session, in one `batch`, with no `accounts` row                                                                                        |                                      |
| Fill a username           | Sign-in of an account whose user has `username` NULL  | `UPDATE users SET username = ? WHERE id = ? AND username IS NULL`, retried with the next name on a UNIQUE clash                                                                          | Primary key                          |
| Set a username            | `PATCH /api/me/username`                              | `UPDATE users SET username = ? WHERE id = ?`. A UNIQUE clash is `UsernameTaken`                                                                                                          | Primary key                          |
| Search a user             | `GET /api/users/search`                               | `SELECT id, display_name, username, avatar_url FROM users WHERE username = ? AND id <> ?`                                                                                                | `users_by_username`                  |
| List friends              | `GET /api/friends`                                    | `SELECT f.state, u.id, u.display_name, u.username, u.avatar_url FROM friendships f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? AND u.username IS NOT NULL`                    | Primary key (`user_id` prefix)       |
| Find a relation           | Search, send, accept, decline, remove, stats          | `SELECT state FROM friendships WHERE user_id = ? AND friend_id = ?`                                                                                                                      | Primary key                          |
| Count friends or requests | Before a send or an accept                            | `SELECT COUNT(*) FROM friendships WHERE user_id = ? AND state = ?`                                                                                                                       | Primary key (`user_id` prefix)       |
| Send a request            | `POST /api/friends/requests`                          | Two `INSERT`s, `(me, other, 'outgoing')` and `(other, me, 'incoming')`, in one `batch`                                                                                                   |                                      |
| Accept a request          | Accept, or a send when they asked first               | `UPDATE friendships SET state = 'friends' WHERE user_id = ? AND friend_id = ? AND state != 'friends'`, for each side, in one `batch`                                                     | Primary key                          |
| Decline, cancel or remove | The two `DELETE` routes                               | `DELETE FROM friendships WHERE user_id = ? AND friend_id = ? AND state IN (...)`, for each side, in one `batch`. A request route lists `outgoing` and `incoming`, Remove lists `friends` | Primary key                          |
| Friend stats              | `GET /api/friends/:userId/stats`                      | The friend's totals, as in history. The head to head joins `match_players` to itself on `room_id` for the two users, grouped by the caller's `outcome`. Both leave out `aborted`         | `match_players_by_user`, primary key |
| Load me                   | `GET /api/me`                                         | `SELECT display_name, avatar_url, username, title, EXISTS (SELECT 1 FROM ratings WHERE user_id = users.id) AS rated FROM users WHERE id = ?`                                             | Primary key, `ratings` primary key   |
| Save a rating             | `POST /api/rating`                                    | `INSERT INTO ratings (user_id, stars, feedback, created_at) VALUES (?, ?, ?, ?)`. A UNIQUE clash on `ratings.user_id` is `AlreadyRated`                                                  |                                      |
| Unlock titles             | A win is saved, `GET /api/titles`                     | `INSERT OR IGNORE INTO achievements ... SELECT` over the player's `match_players` and `matches`                                                                                          | `match_players_by_user`, primary key |
| List titles               | `GET /api/titles`, after a win is saved               | `SELECT title, unlocked_at FROM achievements WHERE user_id = ?`. The list also reads `SELECT title FROM users WHERE id = ?`                                                              | Primary key (`user_id` prefix)       |
| Unlock a computer title   | `POST /api/titles/computer`                           | `INSERT OR IGNORE INTO achievements (user_id, title, unlocked_at) VALUES (?, ?, ?) RETURNING title`                                                                                      |                                      |
| Wear a title              | `PUT /api/me/title`                                   | `UPDATE users SET title = ?2 WHERE id = ?1 AND (?2 IS NULL OR EXISTS (SELECT 1 FROM achievements WHERE user_id = ?1 AND title = ?2)) RETURNING id`. No row is `TitleLocked`              | Primary keys                         |
| Create a session          | Sign-in                                               | `INSERT INTO sessions ...`                                                                                                                                                               |                                      |
| Delete a session          | Sign-out                                              | `DELETE FROM sessions WHERE token_hash = ?`                                                                                                                                              | Primary key                          |
| Delete expired sessions   | Once a day                                            | `DELETE FROM sessions WHERE expires_at < ?`                                                                                                                                              | `sessions_by_expiry`                 |
| Delete a user's sessions  | Account deletion                                      | `DELETE FROM sessions WHERE user_id = ?`                                                                                                                                                 | `sessions_by_user`                   |
| Delete a user             | Account deletion                                      | `DELETE FROM users WHERE id = ?`, which cascades to `accounts`, `sessions`, `friendships`, `ratings`, `achievements` and `match_players`                                                 | Primary key, `friendships_by_friend` |
| Load a profile            | User object wakes, lobby list, Room builds a snapshot | `SELECT display_name, avatar_url, title FROM users WHERE id = ?`                                                                                                                         | Primary key                          |
| Save a finished match     | Match ends                                            | `INSERT OR IGNORE` into `matches`, then two `INSERT OR IGNORE ... SELECT ... WHERE EXISTS` into `match_players`, and for a win the unlock of the winner's titles, in one `batch`         |                                      |
| Load history              | History page                                          | See below                                                                                                                                                                                | `match_players_by_user`              |
| Count history totals      | History page                                          | See below                                                                                                                                                                                | `match_players_by_user`              |

The history query pages by `ended_at` and `room_id`, not by offset. An offset page shifts when a new match ends while the player scrolls. The cursor is the last row's `ended_at` and `room_id`, sent as `<endedAt>.<roomId>`. The first page has no cursor, so it leaves out the `AND (...)` line. A request with no `outcome` leaves out the `mp.outcome` line, so it lists all matches, aborted ones included:

```sql
SELECT m.room_id, m.mode, m.preset, m.reason, m.turns, m.started_at, m.ended_at, mp.seat, mp.outcome
FROM match_players mp
JOIN matches m ON m.room_id = mp.room_id
WHERE mp.user_id = ?1
	AND mp.outcome = ?2 -- 'win', 'loss' or 'draw', only when the request has an outcome filter
	AND (mp.ended_at < ?3 OR (mp.ended_at = ?3 AND mp.room_id < ?4))
ORDER BY mp.ended_at DESC, mp.room_id DESC
LIMIT 21;
```

The filter does not change the order or the cursor, so a filtered list pages with no repeat and no gap. `match_players_by_user` finds the user's rows in `ended_at` order, and the `mp.outcome` test is made on each row it reads. One player's rows are few, so an index that includes `outcome` is not worth its writes, and the filter needs no new column or migration.

The query asks for 21 rows and returns the first 20. The `nextCursor` is set only when a 21st row exists, so the last page always has `nextCursor: null`, even when a player has exactly 20 or 40 matches.

To show the opponent's name, the Worker runs one more query for the opponents on the page, and skips it when the page is empty:

```sql
SELECT mp.room_id, mp.user_id, u.display_name, u.avatar_url
FROM match_players mp
JOIN users u ON u.id = mp.user_id
WHERE mp.room_id IN (...) AND mp.user_id != ?1;
```

The totals on top of the History screen come from one more query. It counts over all of the player's matches, so the filter and the cursor do not change it, and it runs on every page. Aborted matches are left out of the query and so are in none of the three counts. A missing outcome has no row, and the Worker reads it as 0:

```sql
SELECT outcome, COUNT(*) AS n
FROM match_players
WHERE user_id = ?1 AND outcome != 'aborted'
GROUP BY outcome;
```

It reads the same `match_players_by_user` range of the user's rows as the page query, whole, not one page of it. No count is stored: a stored count would need a column or a table, and every match end would have to keep it in step with the rows. The count and the page are two separate queries, so a match that ends between them can make the totals and the list disagree by one until the next load.

A deleted opponent's `match_players` row is gone (`ON DELETE CASCADE`), so the match has no opponent row and shows as "Deleted player".

### Rules for writes

- Writes that belong together go in one `Db.batch`, which runs D1's `batch` as one transaction. A failed batch writes nothing, so a retry is safe. Creating a user with its account, and saving a match with its players, are both batches. A new user's batch also carries the `username`: a UNIQUE clash on it writes nothing, and the Worker runs the batch again with the next name.
- The match save uses `INSERT OR IGNORE`, so a retry from the Room's outbox never adds a duplicate. Each `match_players` row is inserted only `WHERE EXISTS (SELECT 1 FROM users WHERE id = ?)`: a player who deleted their account before the save has no row, and the `matches` row and the other player's row still save. `OR IGNORE` does not cover a foreign-key error, so without the guard the batch would fail on every retry.
- A friend write changes both rows of a pair in one `batch`. A send is refused before the write when the caller's row exists: `friends` is `AlreadyFriends`, `outgoing` is a no-op, and `incoming` becomes an accept. Accept, decline, cancel and remove each act only on the state they name, so declining never deletes a friendship and removing never deletes a pending request. A write that finds nothing to change is a no-op and tells nobody.
- The Worker stores only the SHA-256 hash of a session token. A leaked database does not leak working sessions.
- The provider's access token is never stored.

### Session lifetime

| Setting                  | Value                                                           |
| ------------------------ | --------------------------------------------------------------- |
| Session length           | 30 days                                                         |
| Extended when            | A request arrives with fewer than 7 days left                   |
| Expired sessions deleted | Once a day at 03:00 UTC (`0 3 * * *`), by a Worker cron trigger |

A lookup also checks `expires_at`. An expired row that the cron job has not deleted yet still fails the check.

An extension moves `expires_at` to 30 days from now. `GET /api/me` also sends the same token again in `Set-Cookie`, so the cookie's `Max-Age` restarts and the browser does not drop the cookie before the row expires. Every request that checks the session extends it: the socket upgrade, `/api/me`, the OAuth callback's link check and the dev match. Only `/api/me` sends the cookie again, so the client's next `/api/me` call refreshes it after the others. The `UPDATE` carries `AND expires_at > ?` and `RETURNING token_hash`: a row that sign-out deleted or that expired since the lookup matches nothing, and then `/api/me` sends no cookie. An extension is best effort: if the `UPDATE` fails, the Worker logs it and the player stays signed in on the old expiry, and the next request tries again.

`POST /auth/logout` deletes the row by token hash and expires the cookie. It answers 204 even with no cookie, so signing out twice is safe.

### Data kept about a user

| Data             | Why it is kept                                                                                                                                                                                                                                                                   | Where                      |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Display name     | Shown to opponents and in history                                                                                                                                                                                                                                                | `users`                    |
| Username         | The name friends search for by exact match, and the Settings field changes it. Made from the local part of the email at the first sign-in (or from the dev name), so it can echo the address. Another player who types it exactly sees the display name, username and avatar URL | `users`                    |
| Avatar URL       | Sent to the opponent's device. The client draws initials, never the picture, so nothing uses it today                                                                                                                                                                            | `users`                    |
| Email            | Kept with the account. No code reads it: accounts link by provider id, never by email, and there is no recovery flow. It is only for checking who writes about their data                                                                                                        | `accounts`                 |
| Provider user id | To find the account at sign-in                                                                                                                                                                                                                                                   | `accounts`                 |
| Friends          | The friend list, the requests sent and the requests got, so friends can see each other's name, username and record. Removing a friend deletes both rows                                                                                                                          | `friendships`              |
| Rating           | The stars and the optional feedback of the player's one rating of the game, so the game can be improved. The player cannot change it. Kept with the user id, so it is deleted with the account                                                                                   | `ratings`                  |
| Titles           | The titles the player has earned, and the one they wear, which friends and opponents get                                                                                                                                                                                         | `achievements`, `users`    |
| Match results    | History                                                                                                                                                                                                                                                                          | `matches`, `match_players` |

Deleting a user deletes their accounts, sessions, `friendships` rows (both sides), `ratings` row, `achievements` rows and `match_players` rows through `ON DELETE CASCADE`. Their opponents' history keeps the `matches` row and shows the deleted player as "Deleted player".

### Account deletion

A player deletes their own account with `DELETE /api/me` ([Delete account](system-design.md#delete-account)). [The decision record](../decisions/account-deletion.md) gives the options that were weighed. What each store loses:

| Store                | What happens                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions`           | Every row of the user is deleted first, so no tab can open a new socket                                                                                                                              |
| `users`              | The row is deleted last. The cascade removes `accounts`, any `sessions` left, the user's `match_players` rows and both rows of each of their friendships and requests, their titles and their rating |
| `matches`            | Kept. The opponent's history shows the match with no opponent row, as "Deleted player"                                                                                                               |
| User object          | The alarm is removed and `deleteAll()` empties the storage, after the queue spot and the invites are cleared                                                                                         |
| Matchmaker           | `leave` drops the user from the waiting list                                                                                                                                                         |
| Room                 | Untouched. Its `seats` hold the bare user id until the cleanup alarm deletes the room, at most 3 days after it closes                                                                                |
| D1 Time Travel, logs | Not reached. Time Travel keeps up to 30 days, Cloudflare logs up to 7                                                                                                                                |

Signing in again with the same provider account finds no `accounts` row, so it creates a new user with an empty history.

## Room storage

Each Room has its own SQLite database. The Room creates the tables in its constructor if they do not exist yet. A Room lives for at most a few days, so its schema needs no migration files: `meta.schema_version` records the version, and a Room that finds an old version ends its match as aborted.

```sql
CREATE TABLE IF NOT EXISTS meta (
	room_id TEXT PRIMARY KEY,
	schema_version INTEGER NOT NULL,
	setup TEXT NOT NULL,            -- MatchSetup as JSON
	seats TEXT NOT NULL,            -- { A: UserId, B: UserId } as JSON
	first_seat TEXT NOT NULL,
	status TEXT NOT NULL,           -- waiting, playing, ended, closed
	created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS state (
	id INTEGER PRIMARY KEY CHECK (id = 1),   -- one row only
	seq INTEGER NOT NULL,
	game TEXT NOT NULL,             -- GameState as JSON
	turn_deadline INTEGER,          -- when the bank of the seat to move runs out
	draw_offer TEXT,
	rematch_ready TEXT NOT NULL,    -- JSON array of seats
	seats_seen TEXT NOT NULL DEFAULT '[]'   -- JSON array of seats that have connected at least once
);

CREATE TABLE IF NOT EXISTS moves (
	seq INTEGER PRIMARY KEY,
	seat TEXT NOT NULL,
	kind TEXT NOT NULL,             -- turn or dam
	points TEXT NOT NULL,           -- JSON array of PointId
	captured TEXT NOT NULL,         -- JSON array of PointId
	at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tallies (
	seat TEXT PRIMARY KEY,          -- one row for each seat that has made a king or called DAM
	kings INTEGER NOT NULL DEFAULT 0,
	dams INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS clock (
	seat TEXT PRIMARY KEY,          -- one row for each seat that has moved
	bank_ms INTEGER NOT NULL        -- what the seat had left after its last move, the increment included
);

CREATE TABLE IF NOT EXISTS deadlines (
	kind TEXT NOT NULL,             -- start, turn, afk_ask, afk_answer, reconnect, rematch, outbox, release, cleanup
	seat TEXT NOT NULL DEFAULT '',  -- set for reconnect, empty otherwise
	at INTEGER NOT NULL,
	PRIMARY KEY (kind, seat)
);

CREATE TABLE IF NOT EXISTS outbox (
	room_id TEXT PRIMARY KEY,
	summary TEXT NOT NULL,          -- MatchSummary as JSON
	attempts INTEGER NOT NULL DEFAULT 0
);
```

`init` writes `meta`, `state` and the `start` deadline (`created_at` + 20 s) in one transaction, with status `waiting`, `seq` 0 and `turn_deadline` empty. When the second seat connects for the first time, `seats_seen`, `meta.status = 'playing'`, `turn_deadline` (a full bank from now, plus `OPENING_MS` for the opening scene), the `turn` deadline row (same time), the `afk_ask` row (`AFK_CHECK_SECONDS` plus `OPENING_MS` from now) and the deletion of the `start` row happen in one transaction. A seat with no open socket at that moment, because it left while the match waited, then gets a `reconnect` row like a seat whose socket closes during play. `turn_deadline` is empty while the match waits.

A turn writes `state`, replaces the `turn` deadline row (the same time as `turn_deadline`), saves the mover's `clock` row, replaces `afk_answer` with a fresh `afk_ask`, and adds one `moves` row (`kind` turn, `points` the path) in the same transaction. The mover's bank is `turn_deadline` minus now, plus the increment (on the first move, at most a full bank before the increment), and the next `turn_deadline` is now plus the next seat's bank. A seat with no `clock` row has a full bank. `clock` is a table of its own, like `tallies`, so a Room that was playing before it existed keeps `schema_version` 1: its seat to move keeps the old 30-second deadline for that turn and then gets a full bank, because a seat with no `clock` row after the first two turns marks such a Room. Both seats run on banks after it. A DAM claim adds a `moves` row with `kind` dam, where `points` and `captured` both hold the claimed points, and restarts `afk_ask`. It keeps `turn_deadline` and writes no `clock` row, because the claim earns no increment. A turn that promoted a stone also adds one to `tallies.kings` for the mover, and a DAM claim adds one to `tallies.dams`, in the same transaction. A seat with no row has counted nothing, so a match already running when `tallies` first appears counts only from then on. `tallies` is a table of its own, so a Room created before it existed gets it empty and keeps `schema_version` 1. The Room never writes one without the other. Every accepted action bumps `seq`, so a draw offer or the end of the match leaves a gap in `moves.seq`. A turn also clears `draw_offer` when the mover is the seat that did not make the offer.

The `afk_ask` alarm replaces `afk_ask` with `afk_answer` and bumps `seq` in one transaction, and `game:present` from the seat to move does the reverse. Both bumps carry a `game:afk` message. A playing match has one of the two rows, never both.

A socket that closes while the match is playing inserts the seat's `reconnect` row and bumps `seq` in one transaction. The seat's next connect deletes that row and bumps `seq` in one transaction. Both bumps carry a `game:presence` message.

`endMatch` sets `meta.status = 'ended'`, bumps `seq`, empties `turn_deadline` and `draw_offer`, deletes the `start`, `turn`, `afk_ask`, `afk_answer` and `reconnect` rows, inserts the `outbox` row, and saves the `rematch` deadline (15 s after the end) and the `outbox` deadline (10 s after the end, the first backoff step, so the alarm does not race the write that `endMatch` makes at once), all in one transaction.

The `outbox` row holds the summary until D1 has taken it. Writing it to D1 is "Save a finished match". When the write succeeds, the row and the `outbox` deadline are deleted in one transaction. When it fails, `attempts` goes up by one and the `outbox` deadline moves to the next try, in one transaction. The wait is 10 s × 2^(failures before this one), up to 1 hour: 10 s after the first failure, 20 s after the second, 40 s after the third. A permanent D1 error retries every hour forever. A deleted player is not one: the save skips the `match_players` row of a user who no longer exists ([Rules for writes](#rules-for-writes)).

Closing the room (the rematch deadline, or a player pressing Back to lobby with `room:leave`) sets `meta.status = 'closed'`, deletes the `rematch` row, and saves the `cleanup` deadline (3 days later) and the `release` deadline (10 s from now, so the calls made at once come first), in one transaction. The `release` row is the mark that a `User.release` call has not answered yet. Its time is the next try, 10 s after a failure or after a crash, and the row is deleted when both calls have answered. The `cleanup` deadline waits 1 hour more while an `outbox` row or a `release` row is left. A rematch closes the room differently: `closeMoved` sets `status = 'closed'`, deletes the `rematch` row and saves the `cleanup` deadline, with no `release` row, because both users moved to the new room. `close` also sets `state.rematch_ready` to `[]`; `closeMoved` leaves it, so a closed room with both seats in `rematch_ready` is one that moved, and a socket that opens in it is sent `room:moved`.

The `game` column stores the whole `GameState` as JSON, so the Room reads one row to rebuild the match after hibernation. The board has at most 37 points, so the JSON stays well under 2 KB.

After every write above the Room sets the alarm to the smallest `at` in `deadlines`, or removes it when the table is empty, and the alarm checks each due row against `meta` and `state` before it acts. When the match closes, the cleanup alarm calls `deleteAll()` and the object's storage is gone.

## User storage

The User object stores a few keys in its key-value storage. Each query reads one key, except that reading an `inviting` status also reads `invitesOut`. Account deletion empties it with `deleteAll()` and removes the alarm. Each value is stored as JSON and decoded with a schema on every read (`StoredStatus`, `InviteIn`, `InviteOutRow` with a nullable `to`, and the profile).

| Key          | Value                                                                                                |
| ------------ | ---------------------------------------------------------------------------------------------------- |
| `status`     | `{ status, queue?, roomId?, opponent?, claimedAt?, inviteId?, inviter?, retryAt? }`                  |
| `invitesOut` | A list of `{ inviteId, to, setup, status, reason?, match?, expiresAt }`                              |
| `invitesIn`  | A list of `{ inviteId, from, setup, expiresAt }`                                                     |
| `profile`    | `{ name, avatarUrl, title? }`, copied from D1 and refreshed at each sign-in and each change of title |
| `deadlines`  | A list of `{ inviteId, at }` for invite expiry, one for each open invite                             |

A user whose `status` key was never written is `idle`. `status` holds the internal status, so it can be `accepting`. `inviteId` is set while the user is `inviting` (the invite it waits on) and while it is `accepting` (the invite it asks the inviter about). `inviter` and `retryAt` (epoch milliseconds) are set with `accepting`: the alarm asks the inviter again at `retryAt`, and moves it 10 seconds ahead after each failed ask, until the inviter answers. They let a user whose object was evicted mid-accept finish from its alarm. `queue` is `{ mode, preset }`, set when the user joins the queue: it names the Matchmaker for `queue:leave`, and the claim keeps it so that `unclaim` can put the user back in `queued`. `roomId` is set while the user is `in_match`. `opponent` is the opponent's `PlayerCard`. `notifyMatch` saves it, and the lobby socket sends `match:found` again from it when a tab connects. `claimedAt` is epoch milliseconds, set by the claim: an `in_match` status with no `opponent` goes to `idle` 30 seconds after `claimedAt`, when the User alarm fires or at the next event that reads the status, whichever comes first. The deadline is not stored in `deadlines`: the alarm is set to `claimedAt` and 30 seconds ([Join the queue](system-design.md#join-the-queue)). `release` and `moveRoom` write a status without `opponent` and `claimedAt`. This is Durable Object storage, not D1. `invitesIn` holds what `invite:received` carries, and the lobby sends it as it is, so a row has the invite's `setup` too. A user with no `profile` yet loads it from D1 the first time the object needs it and stores it.

In `invitesOut`, `to` is always the invitee's `PlayerCard` (the same card the lobby sends as `inviteOut.to`), written with the row. `expiresAt` is 30 seconds after the invite was sent. An older build, with invite links, could store a row with `to: null`. Reads skip such a row, and a user still `inviting` on one reads as `idle`. The next write of `invitesOut` removes it.

`reason` is set when the invite closes, to the `InviteClosed` reason (an accepted invite has none). An answer to a closed invite carries it, or `expired` when the invite is no longer in the list. `status` follows the reason: `expired` is `expired`, `declined` and `accepted_elsewhere` are `declined`, and `cancelled` and `busy` are `cancelled`. `match` is `{ roomId, firstSeat }`, set when the invite is accepted and before `Room.init` is called: the row is what the outcomes race on, and it lets a repeated `acceptInvite` answer with the same room, and an inviter that woke before it confirmed the room start it again with the same arguments. The inviter's own status becomes `in_match` only after `Room.init` succeeded.

`deadlines` has one entry for each pending invite: every close removes the entry of its invite. The User alarm is set to the earliest `at`, the stale-claim deadline or `retryAt`.

Closed invites are removed from `invitesOut`, and unanswered copies from `invitesIn`, 1 hour after their `expiresAt`. The rows keep no close time, and `expiresAt` is never before the close, so a closed invite stays at least an hour. The pruning runs when the list is next written, so a User object never grows past a few kilobytes.

## Matchmaker storage

| Key       | Value                                     |
| --------- | ----------------------------------------- |
| `waiting` | An ordered list of `{ userId, joinedAt }` |

`joinedAt` is epoch milliseconds. The list is in order of arrival, and the first entry is the player who waited longest. A user appears in the list at most once. `join` does nothing for a user who is already in it. A Matchmaker never written has an empty list.

The Matchmaker's name is its key, `mm:{mode}:{preset}`, for example `mm:16:klasik`. It builds the match setup from that key. Only the list lives in storage. The lock around the list and the flag that marks a running pairing loop live in memory: an evicted object has lost its loop too, and the next `join` starts a new one.

## Decoding stored data

Every read from D1 or from object storage goes through a Schema for that row or key. The data is our own, so a decode failure means our code wrote something wrong. The object dies, and the error shows in the logs. See [Trust boundaries](system-reference.md#trust-boundaries).

## Migrations for D1

- Migration files live in `apps/worker/migrations`, named `NNNN_description.sql`.
- Alchemy applies them to the local D1 at `alchemy dev` and to each stage at deploy.
- A migration only adds. To drop or rename a column, add the new column first, deploy code that writes both, then remove the old column in a later migration.
- Never edit a migration after it is merged. Write a new one.

## Later tables

These come with later features. They are listed so that today's tables leave room for them.

| Table                                           | Feature                                     |
| ----------------------------------------------- | ------------------------------------------- |
| `elo(user_id, mode, rating, games, updated_at)` | Elo ratings, one row for each user and mode |
| Replays in R2                                   | Full move lists as JSON, keyed by `room_id` |
