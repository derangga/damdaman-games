-- The friends epic. The username column is nullable: sign-in fills it when it is NULL.
ALTER TABLE users ADD COLUMN username TEXT;

CREATE UNIQUE INDEX users_by_username ON users(username);

-- Two rows for each pair, one from each side, always written in one batch. The primary key serves the list of a user.
CREATE TABLE friendships (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	state TEXT NOT NULL CHECK (state IN ('outgoing', 'incoming', 'friends')),
	created_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, friend_id)
);

-- The cascade of a deleted user reaches the rows that name them as `friend_id`, and without this index it reads the whole table.
CREATE INDEX friendships_by_friend ON friendships(friend_id);
