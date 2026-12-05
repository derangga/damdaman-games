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
