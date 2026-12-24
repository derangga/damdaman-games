CREATE TABLE achievements (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	title TEXT NOT NULL,
	unlocked_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, title)
);

ALTER TABLE users ADD COLUMN title TEXT;
