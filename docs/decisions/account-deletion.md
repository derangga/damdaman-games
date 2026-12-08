# Account deletion: the player deletes their own account from Settings

Decided in issue #80.

## Choice

A signed-in player deletes their own account with "Delete account" in Settings. The Worker serves it as `DELETE /api/me`. The user id comes from the session cookie only, so no request can name another account. The delete happens at once and is final: there is no grace period, no second sign-in, and no email.

| Question                  | Answer                                                                                                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opponents' history        | Cascade. The `users` row is deleted, and `ON DELETE CASCADE` removes `accounts`, `sessions` and the player's `match_players` rows. `matches` stays, so the opponent keeps the match and sees "Deleted player".                                     |
| A match in progress       | Refused with 409 `InMatch` while the User status is `in_match` or `accepting`. The player finishes or leaves the match first.                                                                                                                      |
| Queue spot and invites    | Cleared by the User object: `queued` leaves the Matchmaker, `inviting` cancels the invite, `invited` declines every invite it holds.                                                                                                               |
| Sessions and open sockets | Every session row is deleted, on every device. The User object closes every lobby socket. Other tabs reconnect, get 401, and stop, as after a sign-out.                                                                                            |
| Durable Object storage    | The User object removes its alarm and deletes all its storage. A Room keeps the bare user id in its seats until its cleanup alarm deletes the room, at most 3 days after it closes. The Matchmaker keeps nothing once the user left its list.      |
| Confirmation              | A modal dialog like sign-out's. Its buttons are Cancel and a red Delete, and focus starts on Cancel. The body says what is deleted, that opponents see "Deleted player", that signing in again starts a new account, and that it cannot be undone. |
| Logs and backups          | Not reached. D1 Time Travel keeps up to 30 days, server logs up to 7 days. The privacy page says so.                                                                                                                                               |
| Email                     | No email is sent. The privacy page keeps the address for a copy or a fix of data, and for a player who can no longer sign in to Google or GitHub. We delete that account by hand.                                                                  |
| Signing in again          | The provider id is free again, so the same Google or GitHub account creates a new user with an empty history. Nothing from the old account comes back.                                                                                             |

## Why

Self-service deletion is what players expect. Apple (guideline 5.1.1(v)) and Google Play require apps that create accounts to let people start deletion inside the app, and Apple says an email-only route is not enough. Dam-daman is a web app in neither store, but the same reasons apply. Indonesia's personal data protection law (UU PDP 27/2022) gives a right to deletion.

Cascade was chosen over a tombstone row, which keeps the `users` row with its fields blanked. The schema, the history query and the protocol (`HistoryEntry.opponent: null`) already handled a missing opponent, so cascade needed no migration. Opponents see the same "Deleted player" either way. GitHub's "ghost" user looks the same to the people who stay.

A grace period was rejected. It needs a pending state, a `users` column and a cron step to finish the delete, for a game with no paid data. A second sign-in was rejected too: the session and the dialog are enough, and a forced OAuth round trip would lock out players who lost their provider sign-in.

## The order of the steps

```
-> DELETE /api/me
  -> check Origin                                     E: BadOrigin -> 403
  -> User.checkClosable                               E: InMatch -> 409, the player stays signed in
  -> DELETE FROM sessions WHERE user_id = ?           no tab can open a new socket after this
  -> expire the cookie
  -> User.closeAccount                                E: InMatch -> 409, signed out, account kept
  -> DELETE FROM users WHERE id = ?                   cascade
  -> User.closeAccount again                          best effort: a failure is logged, still 204
  -> 204
```

The sessions go before the User object is cleared. The other order left a window: closing a socket makes the tab reconnect 0.5 s later, and a session still in D1 would let that socket open on an account about to be deleted. The Worker checks a session only at the upgrade, so the socket would outlive the account.

Every step is safe to run twice. If one still fails, the answer is 503 and the account remains. The player signs in again and presses Delete again. A match that starts between `checkClosable` and `closeAccount` is refused by the second check, after the sessions are gone: the player is signed out and keeps the account. That race needs a queue claim within milliseconds of the press, and it loses nothing.

`closeAccount` closes the lobby sockets before it calls any other object, so no tab can send `invite:accept` or `queue:join` while it waits. It checks the status again after `leave`, because a Matchmaker claim can land while that call waits.

The Worker calls `closeAccount` once more after the `users` row is gone. A socket upgrade that passed its session check just before the sessions were deleted can still reach the User object after the first call, and a late call from another object can write storage again. The second call closes and empties those. Only an upgrade slower than every step of the delete gets past it.

`closeAccount` fails when the Matchmaker does not answer `leave`, where `queue:leave` only logs it. A stale entry would later `claim` the user, and the claim would write a profile into the emptied storage. `claim` also checks the status before it loads the profile, so a claim on an idle user writes nothing.

## The match save

A Room whose match ended before the delete may still hold its summary in the outbox. "Save a finished match" inserts each `match_players` row only when its user still exists (`INSERT ... SELECT ... WHERE EXISTS`). SQLite's `OR IGNORE` does not cover foreign-key errors, so without the guard the batch would fail and the outbox would retry every hour forever. The `matches` row and the other player's row still save.

## Known limits

- Deleting and signing in again resets a player's record. Nothing depends on it today. Once ratings exist (`ratings` in [the database design](../architecture/database-design.md#later-tables)), a player could reset a bad rating this way. The ratings work must decide whether to keep a trace of deleted provider ids.
- D1 Time Travel and server logs keep data for up to 30 and 7 days. We never restore them into an account.
