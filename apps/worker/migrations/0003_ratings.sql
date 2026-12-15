CREATE TABLE ratings (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
	feedback TEXT CHECK (feedback IS NULL OR length(feedback) <= 500),
	created_at INTEGER NOT NULL
);
