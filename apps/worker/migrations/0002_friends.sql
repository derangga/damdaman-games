-- The username part of the friends epic. The column is nullable: sign-in fills it when it is NULL.
ALTER TABLE users ADD COLUMN username TEXT;

CREATE UNIQUE INDEX users_by_username ON users(username);
