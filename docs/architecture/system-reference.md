# System reference: Dam-daman

This doc lists the types, messages, timers and services of Dam-daman. [The system design](system-design.md) explains how they work together.

## IDs

IDs are branded strings, so a function that takes a `RoomId` rejects a `UserId` at compile time. The prefix makes IDs easy to spot in logs.

| ID             | Format                                                                                               | Made by                                  |
| -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `UserId`       | `us_` and 16 random bytes in lowercase base32 (`a-z`, `2-7`, no padding: 26 characters)              | Worker, at the first sign-in             |
| `RoomId`       | `rm_` and 16 random bytes in lowercase base32 (`a-z`, `2-7`, no padding: 26 characters)              | Matchmaker, or the inviter's User object |
| `InviteId`     | `iv_` and 16 random bytes in lowercase base32 (`a-z`, `2-7`, no padding: 26 characters)              | The inviter's User object                |
| `SessionToken` | 32 random bytes in base64url. D1 stores only its SHA-256 hash.                                       | Worker                                   |
| `PointId`      | `"x,y"`, with x from 0 to 4 and y from 0 to 8. The point must exist on the board for the match mode. | Engine                                   |
| `Seat`         | `"A"` or `"B"`. Seat A starts at the top of the board.                                               | Room                                     |
| `Seq`          | A whole number. It starts at 0 and goes up by 1 with each state change.                              | Room                                     |

## Records

```ts
type Mode = 10 | 16
type PresetName = "klasik" | "wajib-makan" | "raja-terbang"

type RulesConfig = {
	mode: Mode
	backwardMove: boolean
	mustCapture: boolean
	damPenalty: 0 | 1 | 2 | 3
	mustContinueJump: boolean
	king: "oddSteps" | "flying" | "none"
	promotionTarget: "apex" | "farRow"
	drawAfterQuietMoves: number
}

type MatchSetup = { rules: RulesConfig; preset: PresetName | "custom" }

type Stone = { seat: Seat; king: boolean }

type GameState = {
	rules: RulesConfig
	board: ReadonlyMap<PointId, Stone> // empty points are absent
	turn: Seat
	pendingDam: { against: Seat; count: number } | null
	quietMoves: number // turns since the last capture or DAM
	positions: ReadonlyMap<string, number> // position key to times seen since the last capture or DAM
	ply: number // turns played
}

type Turn = { seat: Seat; path: ReadonlyArray<PointId> } // 2 or more points

type PlayerCard = {
	userId: UserId
	name: string
	avatarUrl: string | null
	connected: boolean
	title?: Title // the title the player wears, absent for none
}

type MatchView = {
	seq: Seq
	roomId: RoomId
	setup: MatchSetup
	seats: { A: PlayerCard; B: PlayerCard }
	you: Seat
	game: GameState
	turnDeadline: number // epoch ms, server time: when the bank of the seat to move runs out, plus `OPENING_MS` before the first move. 0 while no clock runs
	serverNow: number // lets the client work out its clock offset
	banks: { A: number; B: number } // ms each seat has left, as of serverNow
	afkDeadline: number | null // epoch ms, server time: when an unanswered still-there check ends the match
	drawOffer: Seat | null
	status: RoomStatus
	stats: MatchStats
	startedAt: number // epoch ms, server time: the room's creation, the same as MatchSummary.startedAt
}

type MatchStats = {
	kings: { A: number; B: number } // stones that became kings
	dams: { A: number; B: number } // DAM claims
}

type InviteOut = {
	inviteId: InviteId
	to: PlayerCard // the friend the invite is for
	setup: MatchSetup
	expiresAt: number // epoch ms: 30 seconds after the send
}

type MatchSummary = {
	roomId: RoomId
	setup: MatchSetup
	seats: { A: UserId; B: UserId }
	firstSeat: Seat
	result:
		| { kind: "win"; winner: Seat; reason: WinReason }
		| { kind: "draw"; reason: DrawReason }
		| { kind: "aborted" }
	turns: number
	startedAt: number
	endedAt: number
}

type WinReason = "no_stones" | "no_moves" | "timeout" | "disconnect" | "resign" | "abandoned"
type DrawReason = "quiet_moves" | "repetition" | "agreed"
```

The number of stones left and the captures available are computed from `board` when needed. They are not stored.

## Variants

| Variant              | Values                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `UserStatus`         | `idle`, `queued`, `invited`, `accepting`, `inviting`, `in_match`. `accepting` is internal. Clients see it as `invited`. |
| `InviteStatus`       | `pending`, `accepted`, `declined`, `expired`, `cancelled`                                                               |
| `InviteClosedReason` | `declined`, `expired`, `cancelled`, `busy`, `accepted_elsewhere`                                                        |
| `RoomStatus`         | `waiting`, `playing`, `ended`, `closed`                                                                                 |
| `QueueKey`           | `mm:{mode}:{preset}`, for example `mm:16:klasik`. There are six.                                                        |

## Errors

All errors are tagged values with context.

Domain errors are expected. The user sees a message.

| Error            | Raised by                | Fields                                                                                                                                                                                                |
| ---------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IllegalTurn`    | Engine, through the Room | `reason`: `not_your_turn`, `not_your_stone`, `bad_path`, `must_capture`, `must_continue_jump`, `backward_step`, `king_step_count`                                                                     |
| `IllegalDam`     | Engine, through the Room | `reason`: `no_pending_dam`, `wrong_count`, `not_opponent_stone`                                                                                                                                       |
| `StaleSeq`       | Room                     | `expected`, `got`                                                                                                                                                                                     |
| `NotPlaying`     | Room                     | `status`                                                                                                                                                                                              |
| `InitConflict`   | Room                     | `message`. `init` was called again with another setup, seats or first seat.                                                                                                                           |
| `RematchClosed`  | Room                     | `message`. `room:rematch` when the room is not `ended`, or the window has closed. The sender gets it as the `error` message.                                                                          |
| `StatusConflict` | User object              | `current` and `wanted`: a `UserStatus`, or `accepting`                                                                                                                                                |
| `InviteClosed`   | User object              | `inviteId`, `reason: InviteClosedReason`                                                                                                                                                              |
| `BadSetup`       | User object              | The setup in `invite:send` does not fit its mode. The sender gets the `error` message with `tag: "ParseError"`.                                                                                       |
| `InviteTaken`    | User object              | `inviteId`. The invite is accepted already, so nobody else may take it. It stays inside the object.                                                                                                   |
| `Busy`           | User object              | `userId`                                                                                                                                                                                              |
| `NotSignedIn`    | Worker                   |                                                                                                                                                                                                       |
| `BadOrigin`      | Worker                   | `origin`                                                                                                                                                                                              |
| `UsernameTaken`  | Worker                   | Another user holds the username. `PATCH /api/me/username` answers it as 409.                                                                                                                          |
| `AlreadyRated`   | Worker                   | The player has rated the game already. `POST /api/rating` answers it as 409. The client takes it as a success.                                                                                        |
| `TitleLocked`    | Worker                   | The player has not earned the title they want to wear. `PUT /api/me/title` answers it as 403.                                                                                                         |
| `NotFound`       | Worker                   | A friend request to a user who does not exist or to the caller, or an accept with no request. Answers 404.                                                                                            |
| `AlreadyFriends` | Worker                   | A friend request to a player who is a friend already. Answers 409.                                                                                                                                    |
| `FriendLimit`    | Worker                   | A player has 200 friends, or 50 requests waiting: a send, or an accept on either side. Answers 409.                                                                                                   |
| `NotFriends`     | Worker, User object      | `GET /api/friends/:userId/stats` for a player who is not a friend (403). `invite:send` to a player who is not a friend, or to yourself: the sender gets the `error` message with `tag: "NotFriends"`. |
| `RateLimited`    | Worker, User object      | Sign-in, sockets, `GET /api/users/search` and `POST /api/friends/requests` (429); the User object: `invite:send`.                                                                                     |
| `OAuthFailed`    | Worker                   | `step`: `state_mismatch`, `token_exchange`, `profile`, `email_not_verified`, `denied`                                                                                                                 |
| `ParseError`     | Any boundary             | The Schema issue                                                                                                                                                                                      |

Platform errors are usually short-lived:

| Error                 | Raised by                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RpcFailed`           | A call to another Durable Object. Fields: `target` (the room, user or Matchmaker key called), `message`. The Worker and the objects raise it when a Room, User or Matchmaker stub fails.                                                                                                                                             |
| `StorageFailed`       | Durable Object storage                                                                                                                                                                                                                                                                                                               |
| `D1Failed`            | D1. Fields: `message`, and `unique` when a UNIQUE constraint refused the write, set to the constraint as D1 names it (`users.username`). Both `Db` adapters fill it, so domain code never reads the message. In the Room's history write it does not stop the match: the summary stays in the outbox, and the alarm writes it again. |
| `RateLimitError`      | The Cloudflare Rate Limit binding. Fields: `message`, `cause`. The Worker logs it and lets the request pass.                                                                                                                                                                                                                         |
| `ProviderUnavailable` | Google or GitHub                                                                                                                                                                                                                                                                                                                     |

[Error policy](system-design.md#error-policy) gives the action for each error.

The sign-in callback answers a failure with a redirect to `/?signin_error=<value>`. The value is one of `state_mismatch`, `token_exchange`, `profile`, `email_not_verified`, `denied` (the `OAuthFailed` steps) or `provider_unavailable` or `rate_limited` (the callback is over its limit). `SignInError` in `apps/worker/src/domain/oauth.ts` lists them, and the web client reads that list.

## Engine

`packages/engine` is plain TypeScript. It has no Effect and no I/O. Rule errors come back as values. A throw is always a bug.

```ts
type Result<A, E> = { ok: true; value: A } | { ok: false; error: E }

board(mode: Mode): Board
initialState(rules: RulesConfig, first: Seat): GameState
legalTurns(state: GameState): ReadonlyArray<Turn>
applyTurn(state: GameState, turn: Turn): Result<TurnOutcome, IllegalTurn>
claimDam(state: GameState, seat: Seat, points: ReadonlyArray<PointId>): Result<GameState, IllegalDam>
outcome(state: GameState): Outcome
positionKey(state: GameState): string

type TurnOutcome = {
	state: GameState
	captured: ReadonlyArray<PointId>
	promoted: boolean
	missedCapture: boolean
}

type Outcome =
	| { kind: "ongoing" }
	| { kind: "win"; winner: Seat; reason: "no_stones" | "no_moves" }
	| { kind: "draw"; reason: "quiet_moves" | "repetition" }
```

| Function       | Returns                                                                 |
| -------------- | ----------------------------------------------------------------------- |
| `board`        | The points, the lines and each point's neighbours for the mode          |
| `initialState` | The start position, with `first` to move                                |
| `legalTurns`   | Every full legal path for `state.turn`, multi-jumps included            |
| `applyTurn`    | The new state, or the first rule the turn breaks                        |
| `claimDam`     | The state with the named stones removed, or why the claim is invalid    |
| `outcome`      | Whether the game goes on, and who won or why it is a draw               |
| `positionKey`  | A string that is equal for equal positions with the same player to move |

`applyTurn` sets `missedCapture` when a capture was possible at the start of the turn and the turn captured nothing. It also sets it when the turn stops a multi-jump early, if `mustContinueJump` is false. When `missedCapture` is true and DAM is on, the returned state has `pendingDam` set against the player who moved.

### Laws to prove

These laws hold for every input. Bend 2 proves them (see [Proofs with Bend 2](tech-stack.md#proofs-with-bend-2)).

| Law                                                                                                              | Holds for                   |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------- |
| The 16-stone board has 37 points, 76 neighbour pairs, and seven points with 8 neighbours                         | `board(16)`                 |
| The 10-stone board has 25 points and 56 neighbour pairs                                                          | `board(10)`                 |
| Stone counts never go up                                                                                         | Any turn and any DAM claim  |
| `applyTurn` accepts every turn from `legalTurns`                                                                 | Any reachable state         |
| `applyTurn` does not change its input                                                                            | Any state and turn          |
| The same state and turn give the same result                                                                     | Any state and turn          |
| In an open rematch window, a client that has every message the Room sent holds the deadline and shows Rematch on | Any order of rematch events |

## Protocol

`packages/protocol` defines one `Schema` tagged union for each direction. The client and the Worker decode with the same schemas.

### Client to server

| Socket | Message            | Fields                   |
| ------ | ------------------ | ------------------------ |
| Lobby  | `queue:join`       | `mode`, `preset`         |
| Lobby  | `queue:leave`      |                          |
| Lobby  | `invite:send`      | `to: UserId`, `setup`    |
| Lobby  | `invite:cancel`    | `inviteId`               |
| Lobby  | `invite:accept`    | `inviteId`               |
| Lobby  | `invite:decline`   | `inviteId`               |
| Room   | `room:sync`        |                          |
| Room   | `game:turn`        | `seq`, `path`            |
| Room   | `game:claim_dam`   | `seq`, `points`          |
| Room   | `game:resign`      | `seq`                    |
| Room   | `game:offer_draw`  | `seq`                    |
| Room   | `game:answer_draw` | `seq`, `accept: boolean` |
| Room   | `game:present`     |                          |
| Room   | `room:rematch`     |                          |
| Room   | `room:leave`       |                          |

`path` and `points` hold at most 37 points, as many as the 16-stone board has. A longer array is a bad message.

`invite:send` names the friend. A `to` who is not a friend of the sender, and a `to` that is the sender, get an `error` message with `tag: "NotFriends"`, and nothing is stored or delivered. The reply to a send that works is `lobby:status` with `inviteOut.to` set to the friend's `PlayerCard`.

### HTTP API contract

`DamdamanApi` in `packages/protocol/src/api.ts` declares the JSON routes with `effect/http-api`: `GET /api/me`, `PATCH /api/me/username`, `DELETE /api/me`, `POST /auth/logout`, `GET /api/history`, `GET /api/users/search`, the six `/api/friends` routes, `POST /api/rating`, `GET /api/titles`, `POST /api/titles/computer` and `PUT /api/me/title`. `DevApi`, beside it, declares `POST /auth/dev` and `POST /api/dev/match`. The Worker implements both with `HttpApiBuilder`, and serves `DevApi` only under the local dev gate. The web client is derived from them with `HttpApiClient.make` (`apps/web/src/net/api.ts`), so it builds no URL and reads no status: it matches on the error's tag.

An error is its encoded tagged struct, with the status declared on its class: `{ "_tag": "NotSignedIn" }` is 401, and `{ "_tag": "NotFound" }` is 404. A request that does not decode is 400 with an empty body. The `Session` middleware reads the session cookie and gives the handler the user, or answers `NotSignedIn`. It has no `HttpApiSecurity` scheme, because the cookie's name depends on the stage.

| Error             | Status |
| ----------------- | ------ |
| `NotSignedIn`     | 401    |
| `BadOrigin`       | 403    |
| `NotFound`        | 404    |
| `NotFriends`      | 403    |
| `AlreadyFriends`  | 409    |
| `FriendLimit`     | 409    |
| `InMatch`         | 409    |
| `UsernameTaken`   | 409    |
| `AlreadyRated`    | 409    |
| `TitleLocked`     | 403    |
| `RateLimited`     | 429    |
| `D1Failed`        | 503    |
| `UserUnavailable` | 503    |
| `RoomUnavailable` | 502    |

`/api/health`, the OAuth start and callback routes and the socket upgrades are not in the contract. Their errors keep the `{ "error": ... }` body.

### HTTP routes for usernames

`Me` (the answer of `GET /api/me`) is `{ userId, name, avatarUrl, provider, username, rated, title }`. `title` is the title the player wears, or `null`. `rated` is true once the player has a row in `ratings`: one query, with `EXISTS (SELECT 1 FROM ratings WHERE user_id = users.id)`. `username` is a `Username` or `null`: it is `null` only for a user who has not signed in since usernames began, and the next sign-in fills it. Every dev user and every new user has one from the start.

`Username` is `Schema.String` checked with `^[a-z0-9_]{3,20}$`. It lives in `packages/protocol` and is the one validator for the generator, the route payload and the Settings field. The format is lowercase only, so the stored value is always lowercase.

| Route                             | Body or query            | Answers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PATCH /api/me/username`          | `{ username: Username }` | 204 and the name is stored. Saving the player's own name again is 204. No session is 401 `NotSignedIn`. An `Origin` that is not `APP_ORIGIN` is 403 `BadOrigin`. Another user holds the name: 409 `UsernameTaken`. A body that does not decode, a capital letter included, is 400 with an empty body. A D1 failure after one retry is 503 `D1Failed`. The Settings field lowercases what the player types, so it never sends a capital.                                                                                                     |
| `GET /api/users/search?username=` | `username: string`       | 200 with `{ userId, name, username, avatarUrl, relation }`, or 200 with `null`. `relation` is the caller's state with that player: `none`, `outgoing` (the caller asked), `incoming` (they asked) or `friends`. The query is lowercased, then matched exactly against `users.username`. It never finds the caller or a user whose username is `NULL`. A query that is not a `Username` is `null`, not 400, and costs no D1 read. No session is 401 `NotSignedIn`. Over the limit is 429 `RateLimited`. A D1 failure after one retry is 503. |

Rate limits: the search shares nothing with the sign-in, socket and invite limits, and the friend request shares this one. The Worker counts each search against the user id with a Cloudflare Rate Limit binding (`SEARCH_LIMIT`, namespace `1004`): 20 searches in 60 seconds. The count comes after the session check and before the query, so a query that is not a username counts too. Exact match still lets a script walk through usernames, and this limit is the brake on that. If the binding itself fails, the Worker logs `RateLimitError` and lets the search through.

### HTTP route for ratings

`RatingGroup` sits behind `Session`. `Stars` is the integer 1 to 5. `Feedback` is a string trimmed on decode, of at most 500 characters, and it may be empty. The payload is `{ stars: Stars, feedback: Feedback }`.

| Route              | Body                  | Answers                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/rating` | `{ stars, feedback }` | 204 and the row is stored, with an empty feedback stored as `NULL`. No session is 401 `NotSignedIn`. An `Origin` that is not `APP_ORIGIN` is 403 `BadOrigin`. The player has a rating already: 409 `AlreadyRated`, and the first row stays. A body that does not decode (stars 0, 6 or 2.5, feedback over 500 characters, a missing field) is 400 with an empty body. A D1 failure after one retry is 503 `D1Failed`. |

`AlreadyRated` comes from `D1Failed.unique` being `ratings.user_id`, the way `UsernameTaken` does. A retry after an insert that committed but whose answer was lost is also a 409, so the client takes 409 as success and the retry is safe. There is no rate limit: the primary key allows one successful write for each player. Deleting the account deletes the rating through the cascade.

### HTTP routes for titles

`TitlesGroup` sits behind `Session`. `Title` is one of `tuyul`, `buto`, `rahwana`, `jago`, `pendekar`, `senopati`, `mahapatih`, `cakrawarti`, `juru-kunci`, `tiga-jurus` and `kebal`. A write checks the Origin: another Origin or none is 403 `BadOrigin`. No session is 401 `NotSignedIn`, a body that does not decode is 400, and a D1 failure after one retry is 503 `D1Failed`.

| Route                       | Body                       | Answers                                                                                                                                                                                                                              |
| --------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/titles`           | none                       | 200 with `{ unlocked: [{ title, unlockedAt }], wearing }`. It unlocks what the saved matches have earned first.                                                                                                                      |
| `POST /api/titles/computer` | `{ level: ComputerLevel }` | 200 with `{ unlocked }`: the level's title (`easy` is `tuyul`, `medium` is `buto`, `hard` is `rahwana`), or an empty list when the player has it. The server never sees a match against the computer, so it takes the client's word. |
| `PUT /api/me/title`         | `{ title: Title or null }` | 204 and the title is worn, or taken off with `null`. The Worker then copies the profile to the User object, which opponents and invites read. A title the player has not earned is 403 `TitleLocked`.                                |

The other titles come from online wins of at least 10 turns: `jago` and `pendekar` for 10 and 50 different players beaten, `senopati`, `mahapatih` and `cakrawarti` for 100, 500 and 1000 wins, `juru-kunci` for a win by leaving no legal move, `tiga-jurus` for a win in each of the three presets, and `kebal` for 10 wins in a row. Aborted matches and shorter wins neither help nor break the row.

### HTTP routes for friends

`FriendsGroup` sits behind `Session`. `FriendCard` is `{ userId, name, username, avatarUrl }`, the same shape as the search's card without `relation`. `FriendWithPresence` is that card plus `{ presence, invitable }` (`PresenceInfo`). A write checks the Origin after the session: another Origin or none is 403 `BadOrigin`, and nothing is written. Every write is safe to repeat. The `:userId` of a path and the `userId` of a body are a `UserId`; one that does not decode is 400 with an empty body. A D1 failure after one retry is 503 `D1Failed`.

| Route                                       | Body         | Answers                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/friends`                          | none         | 200 with `{ friends, incoming, outgoing }`, each a list ordered by name. `incoming` and `outgoing` hold `FriendCard`s. `friends` holds `FriendWithPresence`: the card plus `presence` (`online`, `in_match` or `offline`) and `invitable`. A friend whose User object does not answer is `offline` and not invitable. A user with no username is left out.                                                                         |
| `POST /api/friends/requests`                | `{ userId }` | 204. The request is counted against the search limit first: over it is 429 `RateLimited`. The caller or a user with no `users` row is 404 `NotFound`; a friend is 409 `AlreadyFriends`. A request the caller already sent is a 204 no-op. A request from that player is accepted instead. Over a cap is 409 `FriendLimit`: the caller has 50 outgoing requests or 200 friends, and an accept needs both players under 200 friends. |
| `POST /api/friends/requests/:userId/accept` | none         | 204. 404 `NotFound` when that player sent no request. 409 `FriendLimit` when either player has 200 friends.                                                                                                                                                                                                                                                                                                                        |
| `DELETE /api/friends/requests/:userId`      | none         | 204, whether the caller declines a request they got or cancels one they sent, and also when there is none. A friend stays.                                                                                                                                                                                                                                                                                                         |
| `DELETE /api/friends/:userId`               | none         | 204, also when they are not friends. A pending request stays.                                                                                                                                                                                                                                                                                                                                                                      |
| `GET /api/friends/:userId/stats`            | none         | 200 with `{ overall, headToHead, title }`: the first two are each `{ win, loss, draw }`, and `title` is the title the friend wears, or `null`. `overall` is the friend's own record, and `headToHead` the caller's record in the matches both played. `aborted` matches count in neither. 403 `NotFriends` for a player who is not a friend.                                                                                       |

After a write changes something, the Worker calls `friendsChanged` on the other player's User object, so their open tabs fetch `GET /api/friends` again. A write that changes nothing tells nobody. The call is best effort: the write is done, so a User object that does not answer is logged and the route still answers 204.

### HTTP route for account deletion

| Route            | Body | Answers                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DELETE /api/me` | none | 204 with the session cookie expired: the account is gone and every session with it. No session is 401 `NotSignedIn`. An `Origin` that is not `APP_ORIGIN` is 403 `BadOrigin`. A player who is `in_match` or `accepting` is 409 `InMatch`. A User object that does not answer after the retries is 503 `UserUnavailable`, and a D1 failure after one retry is 503 `D1Failed`. A 409 or 503 after the sessions were deleted still expires the cookie, and the account remains. |

[Delete account](system-design.md#delete-account) has the steps.

### Server to client

| Socket | Message              | Fields                                                                                                                 |
| ------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Lobby  | `lobby:status`       | `status`, `invitesIn`, `inviteOut: InviteOut \| null`                                                                  |
| Lobby  | `match:found`        | `roomId`, `opponent: PlayerCard`                                                                                       |
| Lobby  | `invite:received`    | `inviteId`, `from: PlayerCard`, `setup`, `expiresAt`                                                                   |
| Lobby  | `invite:closed`      | `inviteId`, `reason`                                                                                                   |
| Lobby  | `friends:changed`    | none. A friendship or request of this user changed. The client fetches `GET /api/friends` again.                       |
| Lobby  | `error`              | `tag`, `message`                                                                                                       |
| Room   | `room:snapshot`      | `view: MatchView`                                                                                                      |
| Room   | `game:turn_played`   | `seq`, `seat`, `path`, `captured`, `promoted`, `pendingDam`, `turnDeadline`, `bank`                                    |
| Room   | `game:dam_claimed`   | `seq`, `seat`, `points`                                                                                                |
| Room   | `game:draw_offered`  | `seq`, `by`                                                                                                            |
| Room   | `game:presence`      | `seq` (bumped), `seat`, `connected`, `reconnectDeadline` (null when back)                                              |
| Room   | `game:afk`           | `seq` (bumped), `seat`, `deadline` (null once answered)                                                                |
| Room   | `room:ended`         | `seq`, `summary: MatchSummary`                                                                                         |
| Room   | `room:rematch_state` | `seq` (not bumped), `ready: Seat[]`, `deadline`. A match end sends it right after `room:ended`, with `ready` empty     |
| Room   | `room:titles`        | `unlocked: Title[]`, no `seq`. Sent only to the winner, once D1 has saved the match, and only when it unlocked a title |
| Room   | `room:moved`         | `newRoomId`                                                                                                            |
| Room   | `game:rejected`      | `seq`, `error`: `IllegalTurn`, `IllegalDam`, `StaleSeq` or `NotPlaying`                                                |

### Socket close codes

| Code | Meaning                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- |
| 1008 | Too many bad messages: 10 in one minute                                                   |
| 1011 | The Room could not read a player's profile after one retry, or a socket message hit a bug |
| 4001 | The same seat opened a newer socket, for example in another tab                           |
| 4003 | The user holds no seat in this room                                                       |
| 4029 | The user opened more than 60 sockets in 60 seconds. The client does not retry.            |

The Room closes no socket for a rematch or a Back to lobby. It sends `room:moved` and `room:rematch_state` instead.

### Calls between objects

| Object     | Method                                    | Called by                                     | Safe to repeat                                                                                                     |
| ---------- | ----------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| User       | `claim(roomId, key)`                      | Matchmaker                                    | Yes, for the same `roomId`. Answers with the user's own card.                                                      |
| User       | `unclaim(roomId)`                         | Matchmaker                                    | Yes. Does nothing if the user is not in `roomId`, or was told.                                                     |
| User       | `notifyMatch(roomId, opponent)`           | Matchmaker                                    | Yes. Saves the opponent, and sends `match:found` to every tab.                                                     |
| User       | `deliverInvite(invite)`                   | Inviter's User object                         | Yes, for the same `inviteId`                                                                                       |
| User       | `declineInvite(inviteId, userId, reason)` | Invitee's User object                         | Yes. Does nothing if the invite is already closed.                                                                 |
| User       | `closeInvite(inviteId, reason)`           | Inviter's User object                         | Yes. Does nothing if the invitee no longer holds the invite.                                                       |
| User       | `acceptInvite(inviteId, userId)`          | Invitee's User object                         | Yes. Answers `{ roomId, opponent }` again while A is in that room, and `InviteClosed` once A left it.              |
| User       | `moveRoom(oldId, newId)`                  | Room                                          | Yes. Does nothing if the user is not in `oldId`.                                                                   |
| User       | `setProfile(profile)`                     | Worker, at each sign-in                       | Yes                                                                                                                |
| User       | `release(roomId)`                         | Room, Matchmaker                              | Yes. Does nothing if the user is in another room.                                                                  |
| User       | `friendsChanged()`                        | Worker, after a friends write                 | Yes. Sends `friends:changed` to every lobby socket and changes nothing else. A repeat only costs a fetch.          |
| User       | `presence()`                              | Worker, for each friend in `GET /api/friends` | Yes. Read-only: answers `{ presence, invitable }` from the stored status and the open sockets, and writes nothing. |
| User       | `checkClosable()`                         | Worker, at account deletion                   | Yes. Changes nothing. `InMatch` when the user is `in_match` or `accepting`.                                        |
| User       | `closeAccount()`                          | Worker, twice at account deletion             | Yes. An emptied object is `idle` and has nothing left to clear.                                                    |
| Matchmaker | `join(userId)`                            | User object                                   | Yes. Adds the user once.                                                                                           |
| Matchmaker | `leave(userId)`                           | User object                                   | Yes. Does nothing for a user who is not waiting.                                                                   |
| Room       | `init(setup, seats, firstSeat)`           | Matchmaker, User object, Room                 | Yes, for the same setup. Another one fails with `InitConflict`.                                                    |

## Storage

The tables in D1 and in each Durable Object are in [the database design](database-design.md).

## Timers

Each object sets its one alarm to its earliest deadline.

| Owner | Deadline                               | Length                                                                                                                                                                                     | When it passes                                                                                            |
| ----- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Room  | Start                                  | 20 s after `init`                                                                                                                                                                          | The match ends as aborted and the room closes if a player never connected.                                |
| Room  | Turn                                   | The bank of the seat to move: `BANK_SECONDS`, 300 s by default, at the start, and `INCREMENT_SECONDS`, 5 s by default, added after each move. The first turn has `OPENING_MS`, 3.5 s, more | The player whose turn it is loses by timeout.                                                             |
| Room  | Still-there ask                        | `AFK_CHECK_SECONDS`, 60 s by default, after the turn starts, a DAM claim or an answer. The first ask waits `OPENING_MS` more                                                               | The player to move is asked with `game:afk`. With no open socket, it waits 60 s more.                     |
| Room  | Still-there answer                     | `AFK_ANSWER_SECONDS`, 15 s by default, after the ask                                                                                                                                       | The player to move loses as abandoned.                                                                    |
| Room  | Reconnect, one for each seat           | `RECONNECT_SECONDS`, 60 s by default, after the close                                                                                                                                      | That player loses by disconnect.                                                                          |
| Room  | Rematch                                | 15 s after the match ends                                                                                                                                                                  | The room closes and releases both users. With both seats ready, the move to the new room runs again.      |
| Room  | History outbox                         | At once, then 10 s, 20 s, 40 s and so on, up to 1 h                                                                                                                                        | The Room writes the summary to D1. A failed write is tried again.                                         |
| Room  | Release                                | 10 s after the room closes, if the calls made at once failed                                                                                                                               | The Room calls `User.release` for both players until both calls have answered.                            |
| Room  | Cleanup                                | 3 days after the room closes                                                                                                                                                               | The Room deletes all its storage. While D1 has no summary or a player is not released, it waits 1 h more. |
| User  | Invite expiry, one for the open invite | 30 s after the send                                                                                                                                                                        | The invite expires. The inviter is told, and so is the invitee.                                           |
| User  | Claim                                  | 30 s after `claimedAt`                                                                                                                                                                     | A user who is `in_match` with no opponent saved goes to `idle`.                                           |
| User  | Accept retry                           | 10 s after the accept, and again after each failed ask                                                                                                                                     | A user who is `accepting` asks the inviter again, until the inviter answers.                              |

The Worker has one timer, a cron trigger and not an alarm: "Delete expired sessions" runs daily at 03:00 UTC (`0 3 * * *`). A failure is logged and the next day retries.

## Trust boundaries

Outside data is decoded with `Schema` where it enters. Inside the system, the types are trusted.

| Where data enters                                  | Schema                                                                                                        | When decoding fails                                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| WebSocket message from a client                    | `ClientMsg` (a raw `ping` never gets here: the runtime answers it with `pong`)                                | The sender gets `error` with `tag: "ParseError"` (`game:rejected` cannot carry one). Close with 1008 after 10 bad messages in one minute. |
| OAuth callback query and state cookie              | `CallbackQuery`, `StateCookie`                                                                                | `OAuthFailed` with step `state_mismatch`, back on the landing page. A query with `error` is step `denied`.                                |
| Provider token and profile responses               | `TokenResponse`, `GoogleUser`, `GitHubUser`, `GitHubEmails`                                                   | `OAuthFailed` with step `profile`                                                                                                         |
| HTTP query parameters                              | `RoomId`, `HistoryCursor`, `HistoryFilter` (`outcome`)                                                        | 400                                                                                                                                       |
| Username search query                              | `Schema.String`, then the `Username` check after lowercasing                                                  | `null`, with no D1 read                                                                                                                   |
| Username body                                      | `Username` in `PATCH /api/me/username`                                                                        | 400                                                                                                                                       |
| Rating body                                        | `RatingPayload` (`Stars`, `Feedback`) in `POST /api/rating`                                                   | 400                                                                                                                                       |
| Titles bodies                                      | `ComputerLevel` in `POST /api/titles/computer`, `Title` or `null` in `PUT /api/me/title`                      | 400                                                                                                                                       |
| Dev sign-in body (local only)                      | `DevSignInBody`                                                                                               | 400                                                                                                                                       |
| Dev match body (local only)                        | `DevMatchBody`                                                                                                | 400                                                                                                                                       |
| Session cookie on a request                        | `SessionToken`                                                                                                | `NotSignedIn`, 401                                                                                                                        |
| D1 rows                                            | One row schema for each query                                                                                 | Die                                                                                                                                       |
| Durable Object storage JSON                        | `GameState`, `MatchSetup`, `StoredStatus`, `InviteIn`, `InviteOutRow`, `Deadline`, `StoredProfile`, `Waiting` | Die                                                                                                                                       |
| Server message on the client                       | `ServerMsg`                                                                                                   | Log it, then send `room:sync`                                                                                                             |
| Dev match response on the client                   | `{ roomId: RoomId }`                                                                                          | The dev panel shows that the match could not start                                                                                        |
| `localStorage` settings on the client              | `Settings`                                                                                                    | Use the default of each field that does not decode, and all of them when the text is not JSON. See Settings under Client.                 |
| `localStorage` rating prompt on the client         | `PromptState`                                                                                                 | Use the default state when the text is not JSON or does not decode, and when storage throws. See Rating prompt under Settings.            |
| `localStorage` guest flag on the client            | The exact text `1` under `damdaman.guest`                                                                     | Not a guest: any other text, a missing key, and storage that throws. See Guest mode under Client.                                         |
| `localStorage` pending computer wins on the client | `ComputerLevel[]` under `damdaman:titles:<userId>`                                                            | An empty list: text that is not JSON or does not decode, and storage that throws. See Titles under Settings.                              |

Calls between objects are not decoded again. Both sides ship in the same deployment, and TypeScript checks the call.

### HTTP route for history

| Route                                              | Answers                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/history?outcome=win\|loss\|draw&cursor=` | 200 `HistoryPage`. No session is 401 `NotSignedIn`. Both parameters are optional, but one that is present must be valid: an empty or unknown `outcome` (`aborted` included), or a `cursor` that does not decode with `HistoryCursor`, is 400 with an empty body. No `outcome` lists all matches, aborted ones included. `D1Failed` is retried once, then 503. |

```ts
type HistoryCursor = `${endedAt}.${RoomId}` // decodes to [endedAt, ".", roomId]; opaque to the client
type HistoryFilter = "win" | "loss" | "draw" // the `outcome` query; "aborted" has no filter
type HistoryTotals = { win: number; loss: number; draw: number } // aborted matches are in none of the three
type HistoryEntry = {
	roomId: RoomId
	mode: Mode
	preset: PresetName | "custom"
	seat: Seat
	outcome: "win" | "loss" | "draw" | "aborted"
	reason: WinReason | DrawReason | null
	opponent: PlayerCard | null // null: the opponent deleted their account, shown as "Deleted player"
	turns: number
	startedAt: Millis
	endedAt: Millis
}
type HistoryPage = {
	matches: Array<HistoryEntry> /* at most 20, newest first */
	nextCursor: HistoryCursor | null /* null on the last page */
	totals: HistoryTotals /* over all of the player's matches, whatever the filter and the cursor */
}
```

`totals` is on every page, not only the first: it costs one count per request, and a page then never depends on another page for it. The client keeps the totals of the newest answer, so a filter change does not blank them. The cursor is only a position (`endedAt` and `roomId`), so it works under any `outcome`: the client sends the `outcome` it is paging under with it. The counts are made in D1 on each request. No column or table holds them.

The read side is `loadHistoryPage(userId, { cursor, outcome })` in `services/history.ts`, over `Db`. `History.save` is the write side.

## Services

| Service                                       | Used by                                    | Production                                   | Test                                   |
| --------------------------------------------- | ------------------------------------------ | -------------------------------------------- | -------------------------------------- |
| `Clock`                                       | All                                        | Effect `Clock`                               | `TestClock`                            |
| `Random`                                      | Worker, User, Matchmaker                   | Web Crypto                                   | Web Crypto                             |
| `Digest`                                      | Worker, Room                               | Web Crypto                                   | Web Crypto                             |
| `Db`                                          | Worker, Room and User (through `Profiles`) | D1 binding                                   | SQLite in memory                       |
| `Profiles`                                    | Room, User                                 | `Db`: "Load a profile"                       | In-memory map                          |
| `History`                                     | Room                                       | `Db`: "Save a finished match"                | `Db` on SQLite in memory               |
| `loadHistoryPage` (a function, not a service) | Worker (`GET /api/history`)                | `Db`: "Load history", "Count history totals" | `Db` on SQLite in memory               |
| `RoomStorage`                                 | Room                                       | `ctx.storage.sql`                            | SQLite in memory                       |
| `UserStorage`                                 | User                                       | `ctx.storage`                                | In-memory map                          |
| `QueueStorage`                                | Matchmaker                                 | `ctx.storage`                                | In-memory map                          |
| `Sockets`                                     | User, Room                                 | `ctx.getWebSockets(tag)`                     | A fake that records sent messages      |
| `Alarm`                                       | User, Room                                 | `ctx.storage.setAlarm`                       | Records the time. The test fires it.   |
| `UserNs`, `RoomNs`, `MatchmakerNs`            | Callers of other objects                   | Durable Object namespace stubs               | In-process objects wired to each other |
| `HttpClient`                                  | Worker                                     | `fetch`                                      | Canned provider responses              |
| `OAuthConfig`                                 | Worker                                     | `Config` from Alchemy secrets                | Fixed values                           |
| `RateLimiter`                                 | Worker (sign-in routes)                    | Cloudflare Rate Limit binding                | A fake `limit` that counts keys        |
| `SocketLimiter`                               | Worker (socket routes)                     | Cloudflare Rate Limit binding                | A fake `limit` that counts keys        |
| `InviteLimiter`                               | User object (`invite:send`)                | Cloudflare Rate Limit binding                | A fake `limit` that counts keys        |
| `SearchLimiter`                               | Worker (`GET /api/users/search`)           | Cloudflare Rate Limit binding                | A fake `limit` that counts keys        |

## Client

### Renderer interface

```ts
// The renderer imports nothing from the workspace, so it has its own types. They match the engine's by shape.
type PointId = string // "x,y" on the board grid
type Seat = "A" | "B"
type BoardTheme = "toy" | "kite" | "cement" | "teak" | "sand" | "terrazzo"
type StoneStyle = "glossy" | "paper" | "random" // random is glossy or paper, drawn again at each setBoard and kept for the match
type BoardData = { points: ReadonlyArray<PointId>; lines: ReadonlyArray<ReadonlyArray<PointId>> } // the engine's board(mode) fits
type StoneInstance = { point: PointId; seat: Seat; king: boolean }
type AnimStep = { path: ReadonlyArray<PointId>; captured: ReadonlyArray<PointId> } // one move: the stone at path[0] ends on the last point; an empty path (a DAM claim) only removes the captured stones

interface Renderer {
	init(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<void>
	setBoard(board: BoardData): void // the drawing fits the bounding box of the points, so mode 10 has no triangles
	setBoardTheme(theme: BoardTheme): void // the old board crossfades to the new in 200 ms, at once with reduced motion; works before init and after a lost context
	setStoneStyle(style: StoneStyle): void // redraws the stones at once; each renderer keeps its own theme and style, so one player's choice never reaches another screen
	setReducedMotion(on: boolean): void // on: every slide and hop is a 120 ms crossfade, with no pause, land or float; applies from the next animate
	setOrientation(you: Seat): void // the player's side is always at the bottom
	updateStones(stones: ReadonlyArray<StoneInstance>): void
	showPath(path: ReadonlyArray<PointId>, hints: ReadonlyArray<PointId>): void
	animate(steps: ReadonlyArray<AnimStep>): Promise<void> // plays the steps in order: step 200 ms, hop 260 ms, then land 100 ms; resolves when the last one ends
	pick(x: number, y: number): Promise<PointId | null> // CSS pixels from the canvas's top left; null when no point is within half a step. A promise, because the worker picks
	dispose(): void
}
```

| Backend                                             | Phase | Made by                    |
| --------------------------------------------------- | ----- | -------------------------- |
| Canvas 2D                                           | 1     | `createCanvas2DRenderer()` |
| WebGL2                                              | 6     | `createWebGL2Renderer()`   |
| Any backend, in a Web Worker with `OffscreenCanvas` | 7     | `createWorkerRenderer()`   |
| WebGPU                                              | 7     | `createWebGPURenderer()`   |

`createRenderer()` is what the client calls. When the browser has `transferControlToOffscreen` and `Worker`, `init` hands the canvas to a dedicated Web Worker and the worker runs the backend. Otherwise the backend runs on the main thread. Either way the backend is chosen the same way: WebGPU when `navigator.gpu` gives an adapter and a device, else WebGL2 when a throwaway canvas can make a context, else Canvas 2D. A canvas keeps the first context type it gets, so a backend that fails must fail before it takes the canvas's context. WebGPU asks for its device before it calls `getContext("webgpu")`. A browser without WebGPU gets WebGL2 with no error. Every other method goes to the chosen backend. Call `init` first, because the other methods do nothing before it, except `setBoardTheme` and `setStoneStyle`, which it remembers for the backend.

In the worker, the main thread keeps the input and the size. It watches the canvas with a `ResizeObserver`, reads `devicePixelRatio` and posts the CSS size and the ratio to the worker. It posts every method call too. A tap stays a main-thread pointer event, and `pick` posts the CSS coordinates, so the worker does the picking and replies with the point. `animate` resolves when the worker says the steps ended. A canvas can move to a worker only once, so each renderer needs a new `<canvas>` element. `BoardView` keys its canvas by the board mode for this reason. The board keeps drawing while the main thread is busy, because the worker has its own animation frames.

The WebGL2 backend draws the same picture from a camera that looks straight down on the board. World units are CSS pixels, so every point lands on the pixel the 2D layout gives it, and only the stones show the perspective. The board and its path are drawn by the Canvas 2D code and uploaded as one texture under the stones. The hints go on a second texture drawn over the stones, and are hidden while a step plays, as in Canvas 2D. The stones are one instanced draw of a lathe mesh, and their shadows and the lift ring are one more instanced draw. The stone colours and crowns come from the Canvas 2D `drawStone`, painted into a small texture that is painted again when the stone style changes. Each board theme is a Canvas 2D drawing with seeded noise, so it looks the same every time, painted once per theme and size and then copied each frame; both backends share it. It uses the same timeline as Canvas 2D, draws only while something moves, and `pick` casts a ray through the tap and takes the nearest point to where it meets the board, within half a step. When the context is lost it stops drawing and resolves any pending `animate`, and it rebuilds every GL object and redraws when the context comes back.

The WebGPU backend draws the same scene through the same host, so layout, painting, timing and picking are shared code. Only the GPU layer differs. It has WGSL shaders, one render pipeline each for the board, the shadows and the stones, and bind groups for their uniforms and textures. Its projection maps clip depth to 0 to 1 instead of -1 to 1. `pick` still uses the WebGL2 camera, because depth does not move the ray. It draws into a 4× multisampled texture that it resolves to the canvas. WebGPU has no `generateMipmap`, so the stone atlas gets its mip levels by downscaling in Canvas 2D. When the device is lost it stops drawing and resolves any pending `animate`, then asks for a new device, builds everything again and redraws. The Phase 7 gate compares a WebGPU screenshot with a WebGL2 one of the same position and theme with `bun packages/renderer/dev/compare.ts`.

### Room socket

`net/room-socket.ts` is the store's `MatchSource` over the room socket (`/ws/room?id=`). It decodes each frame with `ServerMsg` and folds it into the store's events. It keeps the `seq` of the last message it applied.

| Message                                       | The client                                                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `room:snapshot`                               | Replaces the view and the `seq`. Always accepted.                                                                                                                              |
| `game:turn_played`, `seq` is last + 1         | Runs the engine's `applyTurn` on its own game and plays the step. It sends `room:sync` if the engine refuses or disagrees on `captured`, `promoted` or DAM.                    |
| `game:dam_claimed`, `seq` is last + 1         | Runs `claimDam` and plays the step.                                                                                                                                            |
| `game:draw_offered`, `seq` is last + 1        | Sets `drawOffer` (an `updated` event: the player's path and the animation queue stay).                                                                                         |
| `room:ended`, `seq` is last + 1               | Sets the status `ended`. A match the engine already finished shows no second event. Another end (resign, agreed draw) is an `updated` event.                                   |
| `game:rejected`                               | Passes the error on. A `StaleSeq` whose `expected` is ahead of the client sends `room:sync`.                                                                                   |
| `room:rematch_state`                          | `seq` equal to the last: a `rematch` event with `ready` and the `deadline` on this clock; `closed` when the deadline is not in the future. Older: ignored. Newer: `room:sync`. |
| `room:moved`                                  | A `moved` event with the new room id, at once, even while a resync waits. The match screen follows it.                                                                         |
| `room:titles`                                 | A `titles` event with `unlocked`, at once, even while a resync waits. It has no `seq`, so it leaves the `seq` alone.                                                           |
| `error` with `tag: "RematchClosed"`           | A `rematchClosed` event: the Rematch button turns off.                                                                                                                         |
| `error`                                       | Logged with `console.warn`.                                                                                                                                                    |
| Any other `seq`, or a frame that won't decode | Logs the frame, sends `room:sync`, and ignores every message until the next snapshot.                                                                                          |

A turn by the seat that did not offer a draw drops the offer, as the Room does. Lobby messages are ignored. The socket also tells the store its connection state: `live`, `reconnecting`, or `closed` for good (4001 replaced, 4003 no seat, 4029 rate limited, or the 60 s window passed). The retry schedule and the 60 s window reset on a socket's first snapshot, not when it opens: the Room may accept a socket and close it with 1011. A tab that becomes visible sends `room:sync` on an open socket and reconnects at once on a closed one.

### Result screen

An online match that has ended shows `app/Result.tsx` in place of the board, on the same `/match?room=` route and the same socket, so the rematch buttons can talk to the Room. There is no `/result` route: a bare `/result` has no room, so it goes where any unknown path goes: the landing screen, which sends a signed-in player on to the lobby. The screen shows the headline (a crowned stone with sparks when the player won, still under reduced motion), stones captured, kings made and DAM calls for each player, and the setup, the move count and the match length. The Room counts kings and DAM calls in `tallies` and sends them as `MatchView.stats`, and the client's fold adds one for each `game:turn_played` with `promoted` and each `game:dam_claimed`. The length is `serverNow - startedAt`. A finished match sets `serverNow` to the Room's `endedAt` (`room:ended`), so a client that was there at the end shows the real length. When the engine ended the match, the fold emits that as an `updated` view after the last `played`. A client that connects after the end reads `serverNow` as its connection time, up to the 15 s rematch window late. `startedAt` is the room's creation, up to 20 s before the match starts, like `summary.startedAt`. The rematch zone follows `rematchStatus` (`match/rematch.ts`): `open` with a 15 s ring counted down from the Room's `deadline` on this client's clock, `waiting` after this player pressed, `starting` once both did, `closed` when the deadline passes, the Room says so, or the room is `closed`, and `pending` until the Room has said anything, which it does right after `room:ended`. Rematch is on only in `open` with a live socket. Back to lobby sends `room:leave` and goes to the lobby. `room:moved` replaces the URL with the new room and opens its socket in the same screen. The local game keeps its banner and its own Play again.

A new title shows as a card (`titles/NewTitles.tsx`) with a Wear it button: on the result screen, above the table, and beside the banner of a match against the computer. On a phone the result screen then drops the celebration and keeps its buttons at the bottom of the screen. Wear it closes the card. When a match earns several titles, wearing one closes all their cards, and the others wait on the Titles screen. If the change fails, the card stays with the error.

### Rules page

`/rules` is a public page, `app/RulesPage.tsx`. It works signed in or out, and `App` renders it outside `Shell` and outside the lobby routes, so it opens no socket. `app/ReadingFrame.tsx` is the frame for pages that are read: the wordmark, a Back link, the compact language toggle and the content, with no tabs. Other pages that are read share it.

Back leads to the screen the player came from. Each history entry the app makes (`writeEntry` in `app/router.ts`, through `useNavigate`) holds `{ app, from }`, where `from` is the screen of the entry before it. `cameFromApp()` reads it: when it is there Back calls `history.back()`. `useLeaveToLobby()` leaves a match or the tutorial: it calls `history.back()` when `from` is the lobby, and otherwise replaces the entry with the lobby. A page opened cold has no marker, so Back goes to the landing page, and a signed-in player is sent from there to the lobby.

The page says what the code does. `app/rules-content.ts` holds its data: the stone counts come from `initialState`, the bank and the increment from `CLOCK`, the defaults from `customRules`, and each preset's changes from the difference between `presetRules(name, mode)` and `customRules({ mode })`. Option labels, option values and the preset lines are the messages Setup shows (`setup_opt_*`, `setup_king_*`, `setup_promotion_*`, `setup_dam_off`, `PRESET_LINES`), so the two screens cannot drift. Only the plain-words help (`rules_opt_*_help`) and the how-to steps (`rules_step_*`) are written for this page. The pictures are `MiniBoard` positions with a move path, and `apps/web/test/rules.test.ts` plays each one in the engine. Links to the page: Landing, Setup and the About block in Settings (`ABOUT_LINKS`).

### Privacy page

`/privacy` is a public page, `app/PrivacyPage.tsx`, in the same `ReadingFrame` as the rules page and rendered by the same branch of `App`, so it also works signed in or out and opens no socket. Its text is a list of sections in the file, each one a set of messages (`privacy_*`) that the page calls when it draws. Two constants are in the file: `CONTACT_EMAIL`, the address for data requests (a `mailto` link, not a message, so both languages show it as it is), and `LAST_UPDATED`, the date under the title, formatted with `Intl` in the language of the page. Change `LAST_UPDATED` in the same commit as any change to the text, and change the text in the same commit as any change to what the Worker or the browser stores. Links to the page: Landing (in the consent line under the sign-in buttons) and the About block in Settings (`ABOUT_LINKS`). The Google OAuth consent screen points at it ([production setup](../guides/production-setup.md)).

The page says what the code stores today: the email, display name and avatar URL from the provider (`users`, `accounts`), the username made from the email's local part (`users`), the session (`sessions`, only a hash of the token), the match history (`matches`, `match_players`), the rating and feedback (`ratings`), the User object's copy of the profile and its invites, the Room's storage until 3 days after the room closes, and what the browser keeps (`damdaman:settings`, `PARAGLIDE_LOCALE`, `damdaman:pendingInvite`, `damdaman:rating:<userId>`, `damdaman.guest`, the session and OAuth state cookies, the Service Worker cache). The client draws initials, never the avatar picture, so no avatar host sees a player's IP address. Deletion is the Delete account button in Settings. Ratings and feedback are deleted with the account. The page keeps `CONTACT_EMAIL` for a copy or a fix of data, and for a player who can no longer sign in, and it lists what a deletion does not reach: backups, logs and a closed Room's storage. `apps/web/test/privacy.test.ts` checks the link, the date and the deletion text. The page is not a claim that the game follows any law.

### Guest mode

A guest is a player who tapped **Try as guest** on the landing page and has not signed in since. `guestAtom` (`auth/guest.ts`) holds the flag and writes `1` under `damdaman.guest`. A browser that refuses the write keeps the guest until the tab closes.

- **Can.** Play the computer at any level, take the tutorial, and change the board, sound and language settings. Those are per device, so they carry over after sign-in.
- **Cannot.** Join the queue, send or answer invites, see friends or history, set a username, sign out, delete an account or rate the game. A guest's games against the computer do not count toward the rating prompt.
- **Screens.** The lobby says Guest and shows a sign-in card in place of Play, with the tutorial and computer rows and no recent matches or friends. The tabs are Play and Settings. Settings shows the sign-in card in place of the account row, and no Rate us row.
- **Routes.** `/friends`, `/history`, `/setup`, `/settings/account` and `/match?room=…` replace themselves with `/lobby`.
- **Sockets.** A guest opens no lobby socket, on the tutorial and the match screen too, so no invite dialog is mounted.
- **Landing page.** While the flag is set, **Try as guest** reads **Continue as guest**.

### Settings

`/settings` (`app/Settings.tsx`) is a menu: the player's card, a row to Board and stones, a row to Sound and notifications, a row to Titles (not for a guest), the language and the About links. The About list also has a Rate us row, next to Rules and Privacy, until `me.rated` is true (see Rating prompt below). The card opens `/settings/account` (`app/SettingsAccount.tsx`: username, Sign out, Delete account). The rows open `/settings/board` (`app/SettingsBoard.tsx`) and `/settings/sound` (`app/SettingsSound.tsx`). The Titles row opens `/settings/titles` (see Titles below). Back on any of the four goes to `/settings`, even when the page was opened cold.

`settings/settings.ts` keeps what a player chose on this device. Nothing here goes over the network, and the opponent never sees it. The `Settings` schema is saved as JSON under the `localStorage` key `damdaman:settings`, written at once on every change. The language is not in `Settings`: Paraglide keeps it in its own `localStorage` key, `PARAGLIDE_LOCALE`, saved only when the player picks a language. A language the browser merely asked for is never saved (`locale.ts`).

| Field           | Type                                                          | Default  |
| --------------- | ------------------------------------------------------------- | -------- |
| `theme`         | `BoardTheme`                                                  | `toy`    |
| `randomTheme`   | boolean: draw a theme for each match instead of using `theme` | `false`  |
| `stoneStyle`    | `glossy`, `paper` or `random`                                 | `glossy` |
| `effectsVolume` | number from 0 to 1 (the screen shows percents)                | `0.8`    |
| `musicVolume`   | number from 0 to 1                                            | `0.4`    |
| `muted`         | boolean: Mute everything                                      | `false`  |
| `tutorial`      | `unseen`, `done` or `skipped`: see Tutorial                   | `unseen` |

Reading falls back one field at a time: a missing key, a wrong type, a number outside 0 to 1 or an unknown theme gives that field's default and keeps the others. Text that is not a JSON object gives every default. A browser that throws on `localStorage` (private mode) gives the defaults, and a write that throws keeps the choice in `settingsAtom` until the page closes. The old build saved only `damdaman:muted`; when no settings are saved yet, that value is read once into `muted`, and the first change saves the whole `Settings`. `mutedAtom`, `effectsVolumeAtom` and `musicVolumeAtom` are views of `settingsAtom` that write through to it, so `AudioLevels` and the invite sound read the same source.

The match screen reads the settings once when `BoardView` makes its renderer: it sets the stone style and the theme, which `pickTheme` draws at random when `randomTheme` is on, so a match keeps one theme. The Board and stones screen (`/settings/board`) has its own renderer for a live preview of a fixed position, and changes its theme (with the 200 ms crossfade) and stone style as the player chooses.

#### Titles

`/settings/titles` (`app/SettingsTitles.tsx`) shows the title the player wears, with Take it off, and all 11 titles in three groups with how to earn each one. An earned title has a Wear button, and a locked one is dim. It reads `GET /api/titles` when it opens and writes `PUT /api/me/title`. The last list is kept in memory (`titles/cache.ts`), so a return visit shows it at once and refreshes it in the background (`titles/use-titles.ts`). Only a visit with nothing kept shows "Loading", and a failed refresh keeps the old list with a note and a retry. A title worn here or on a new-title card updates the kept list, and an answer to a request sent before that change is dropped and asked for again. A failed change keeps the old title. A guest is sent to the lobby. A friend's profile sheet shows the title they wear under their username.

An online win reaches the screen as `room:titles`. A win against the computer is the client's to report (`titles/pending.ts`): it adds the level to `damdaman:titles:<userId>` first, sends `POST /api/titles/computer`, and removes the level after a success. What did not get through is sent again when the app next loads with a signed-in player. If this visit could not load who the player is, the win waits under `damdaman:titles:unknown` until the next load knows, and signing out drops it. A guest's win is neither saved nor sent.

#### Rating prompt

Signed-in players are asked to rate the game after their third finished match. A rating is 1 to 5 stars and optional feedback. Each player rates once and cannot change it. The prompt shows at most twice, and Settings has a Rate us row until the player rates.

- **Which matches count.** A win, loss or draw, online or against the computer, by a signed-in player. A match cancelled because the opponent never joined, an `over` result with no verdict, pass-and-play on one screen and the tutorial do not count. Everyone starts from zero.
- **When the prompt shows.** In the lobby, after the player leaves the result screen, never on the result screen, so it cannot cover the rematch window or Play again. The first time is once 3 matches have counted. After one dismissal it is once 7 days have passed, after the next counted match. After two dismissals it never shows on its own again.
- **What counts as a dismissal.** Only something the player does on the automatic prompt: Not now, Escape (the `cancel` event) or a backdrop tap. Each counts once. These leave the state unchanged, so the prompt can show again on the next lobby visit: the dialog unmounting (an accepted invite, a queue match or the back button), closing the thank-you message after a send, and closing the dialog opened from Settings. Dismissals are not counted in the dialog's `close` event.
- **An invite comes first.** The prompt does not open while the incoming-invite dialog is showing.
- **The form.** Stars are a required radio group. Feedback is an optional textarea with `maxlength="500"` and a counter. Submit stays disabled until a star is picked. A failed send shows an error in the dialog and keeps the form. `AlreadyRated` is a success.
- **After a send.** A thank-you message, and `useMe().markRated()` sets `rated` to true at once, so the row and the prompt go away with no refetch.
- **Where the state lives.** Per device, in `localStorage` under `damdaman:rating:<userId>`: `{ counted, dismissals, snoozeUntil, lastFinishedAt, lastRoom }`. A second device counts on its own, and the server keeps one rating for each player. An online match counts once for each room id, so a reload that replays the result does not count twice. A match against the computer has no room id and always counts.

### Tutorial

`/tutorial` (`app/TutorialScreen.tsx`) teaches the rules in four short lessons on the Klasik 16-stone rules: step and capture, multi-jump (ngeracik), DAM, and king. It runs in the browser on the engine, with no turn clock, and sends nothing to the Worker. Like the match, it fills the page with no shell and no tab bar: a header holds Leave, the title and the sound switch. For a signed-in player it still holds the lobby socket, so a player still in the queue goes to the match the lobby finds.

A lesson (`tutorial/lessons.ts`, types in `tutorial/lesson.ts`) is data: the stones of a small start position, the seat to move, and a list of steps. A player step is a turn to play, a step the engine must refuse (the backward step of lesson 1), or a DAM claim of any opponent stones. Each player step has the card text and a guide: a ring on one point and an arrow between two. A reply step is the opponent's scripted turn or DAM claim. The player is always seat A, at the bottom. `apps/web/test/tutorial-lessons.test.ts` replays every lesson through `applyTurn` and `claimDam`.

`tutorialSource(lesson)` (`tutorial/source.ts`) is a `MatchSource` that wraps `localSource` with the lesson's start state and sets every view's `you` to A. A turn that matches the step plays, and the reply follows about 600 ms later. A legal turn that is not the scripted one comes back as a `snapshot` of the unchanged view, so the stone goes back with no sound and no rule error, and the card shows a hint. A turn the engine refuses gets the store's normal rejection. The store only offers legal points, so for the refused step the screen sends the arrow's two points to the source itself. The source also reports its progress to the screen: the current step, the hint, and when the lesson is done. Once the last step is played, it sends the view again as `ended`, so the board offers no more moves.

The guide layer (`tutorial/GuideLayer.tsx`) is an SVG over the canvas, placed with the renderer's `layout(board, size, "A")` and `toScreen()`, so the renderer does not change. With reduced motion the ring does not pulse. The lesson card shows the lesson number and the step text, and Skip while the tutorial is still `unseen`. A player who finished or skipped it before only has Leave. The board keeps one size for the whole tutorial: the card holds every text it can show hidden in one grid cell, so its height is the tallest one, and the button slot under the board is never empty. Once a lesson is done, that slot shows Next lesson, or on the last lesson Back to lobby, Play vs computer and Quick match (to Setup), in place of the match buttons.

Progress is the `tutorial` field of `Settings`. The lobby has one tutorial card, in the right column on desktop and under Play on a phone. While the field is `unseen` it offers the tutorial with Start and Skip. After that it is one Play tutorial row that replays it. Under it, in both states, a Play vs computer row opens `/match?vs=computer`. Finishing the last lesson sets `done`. Skip, on the lobby card or in the tutorial, sets `skipped`. Leaving partway changes nothing.

### Computer opponent

`/match?vs=computer` is a game against the computer, on the Klasik 16-stone rules with no turn clock. It runs in the browser on the engine and sends nothing to the Worker: it opens no room socket, makes no request, and leaves nothing in history, D1 or Durable Object storage. Nothing is saved. The lobby, the last lesson of the tutorial and the match screen's Play again all lead to it. `?level=easy|medium|hard` picks the level, and a missing or unknown level is easy, so older links still work. In the lobby the Play vs computer row opens into a card with one button per level (`app/LevelButtons.tsx`), and on the tutorial's last lesson Play vs computer swaps the buttons for the same three. The app does not remember the level: each game starts from a choice, and Play again keeps the level of the game it repeats. A `room` in the URL wins over `vs`, and `/match` alone is still the one-device game.

`match/bot.ts` holds the computer's three levels, as pure functions of a `GameState` and a `random` function. `Level` is `"easy" | "medium" | "hard"`, and `chooseTurn(level, state, random)` plays the turn for that level, or returns undefined when none is legal. Each level gives the same turn for the same `random`.

- Easy (`easyTurn`) takes the legal turn that captures the most stones, and picks at random among equal ones, or among all legal turns when none captures. There is no look-ahead.
- Medium (`mediumTurn`) looks one turn ahead. It prefers a turn that leaves the player no capture and no DAM to claim, and then the longest capture. On 20% of the turns where it has a capture, it plays a step instead, so the player can call DAM against it.
- Hard (`hardTurn`) is a minimax search with alpha-beta pruning, 4 plies deep, trying captures first. The score is the bot's stones minus the player's, each stone worth 10 plus 1 for every row it has advanced, and a king worth 30. A turn that misses a capture is scored after the other seat has claimed DAM, so it costs the stones the claim removes (the claimer takes the missing side's kings and most advanced stones first). A side with no legal turn loses, and the sooner the worse. Equal turns are chosen by `random`. A turn takes well under 300 ms on the opening and on a busy middle game, and a test holds it to that.

`chooseDam(state, random, level)` picks the `count` stones of the opponent that a pending DAM claim removes. Hard takes the stones its search assumes: the opponent's kings first, then the most advanced stones, in the same order the search uses when it scores a missed capture. Easy and medium pick them at random, so a missed capture costs less against them.

`botSource(setup, human, { level })` (`match/bot-source.ts`) is a `MatchSource` that wraps `localSource`. `level` defaults to easy. It sets every view's `you` to the human seat, the human's name to You and the other seat's name to the level's card name, such as "Computer, hard" (`levelName(level)` gives the level's own name). The first mover is chosen at random. About 500 ms after a turn starts for the computer, it plays `chooseTurn` for its level, or claims DAM with `chooseDam` for its level when a claim is pending. It stops its timer when the store unsubscribes, so leaving the screen or Play again cancels a move that is waiting. The match screen puts the human at the bottom, and draws no Draw or Resign controls. At the end it shows the local banner: "You win!" for the human, "Computer wins" with no reason line for the other seat. On a phone the banner is one row, exactly as tall as the buttons it replaces, so the board keeps its size. Play again makes a new `botSource` at the same level.

### Lobby socket

`net/lobby-socket.ts` is the lobby store's `LobbySource` over `/ws/lobby`. It decodes each frame with `ServerMsg`, passes it on, and sends `ClientMsg`. `lobby/store.ts` folds the frames into `lobbyAtom`, and `useLobby()` opens one socket for the whole app, however often it renders. A guest opens no lobby socket.

| Message           | The client                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `lobby:status`    | Replaces `status`, `invitesIn` and `inviteOut`. The server sends it after every change, so it settles anything below.                   |
| `invite:received` | Adds the invite, or replaces the one with the same `inviteId`. Plays the invite sound for a new one, unless sound is off.               |
| `invite:closed`   | Drops the invite, clears `inviteOut` if it was that one, and sets a notice with the reason and whether the invite was the player's own. |
| `match:found`     | Sets `matchFound`. The server sends it again on a reconnect while the player is in a match.                                             |
| `error`           | Sets an error notice with `tag` and `message`.                                                                                          |
| Room messages     | Ignored.                                                                                                                                |

`app/InviteDialog.tsx` is mounted once in `App` for a signed-in player, for every screen that holds the lobby socket (the shell, the tutorial and the match screen). It is a native `<dialog>` that shows the oldest invite in `invitesIn`, with the inviter's name, the setup in one line, a `TimerRing`, Decline and Accept. The ring (`useCountdown`) reads `expiresAt` minus the device clock once when the invite arrives, caps it at 30 seconds, and then runs on `performance.now()`. Escape declines. It enters from `opacity: 0` and `scale(0.95)` in 200 ms, and leaves in 150 ms; with reduced motion it only fades. The sender's waiting card (`app/InviteCards.tsx`) shows the friend's name, the same ring and Cancel. Setup reads `/setup?to=<userId>` and takes the friend's card from the friends list: "Playing with name", and the main button is "Send invite". An id that is not a friend shows a short problem and the usual Setup. Custom rules cannot be queued, so with Custom picked and no friend the main button is "Invite a friend" and opens the friends screen. `setupAtom` keeps the choices for the Setup that the invite comes back to.

The socket reconnects after 0.5, 1, 2, then every 4 s, and never gives up: for a signed-in player the lobby stays open while the app is open. The schedule resets on a socket's first frame. A dropped connection that never sends a close frame (a phone network that drops an idle socket) is caught by a heartbeat: 30 s after the last frame the client sends a raw `ping` text frame, and the Durable Object's auto-response answers a raw `pong` without waking the object (`layerDurableObject` sets it for the User and the Room, so a room socket would get `pong` too). `pong` is dropped before `ServerMsg` decoding. With no frame 10 s after a ping, the client closes the socket and reconnects, and the new socket's first `lobby:status` brings the lobby up to date. When the page becomes visible, an open socket pings at once and a pending retry runs at once. It stops for good on close code 1008, on 4029 (the connection becomes `limited`, and the lobby asks the player to wait a minute and reload), and when a socket that never opened is followed by a 401 from `/api/me` (a browser does not show the status of a refused upgrade). `useLobby()` opens the socket in an effect when the first lobby screen mounts, and leaves it open when the screen unmounts, so a match does not close it. A lobby screen that mounts after the socket stopped for good, or after `disconnectLobby()`, opens a new one. Sign-out calls `disconnectLobby()`, which closes the socket and clears the state.

### Resources and cleanup

| Resource              | Kind                                                                                                              | Cleanup                                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Room socket messages  | Decoded `ServerMsg`, folded into `MatchEvent`s for its listeners                                                  | Closes when the match screen closes                                                                                        |
| Lobby socket messages | Decoded `ServerMsg`, passed to its listeners                                                                      | Closes at sign-out                                                                                                         |
| Reconnect             | Retry after 0.5, 1, 2, then every 4 s, until the 60 s window passes                                               | Stops with its socket                                                                                                      |
| Turn clock display    | `requestAnimationFrame` loop                                                                                      | Stops when the match screen closes                                                                                         |
| Audio context         | Opens at the first tap                                                                                            | Closes at sign-out                                                                                                         |
| Renderer              | `init` and `dispose`                                                                                              | `dispose` frees GPU resources when the screen closes or the context is lost                                                |
| Screen wake lock      | Held while a match is `playing` in this tab                                                                       | Released when the match ends, the screen unmounts or another tab takes the match. Asked for again when the tab is visible. |
| Service Worker cache  | `damdaman-<build>`: the shell and every file under `/assets/`. `/api`, `/auth` and `/ws` never enter it           | The next build's worker deletes it on activate, once the old tabs close                                                    |
| Tab claim channel     | `BroadcastChannel("damdaman-match")`: `hello`, `here` and `take`, decoded with a schema                           | Closes when the match screen closes                                                                                        |
| Invite notification   | A browser notification for each new invite while the tab is hidden, shown by the Service Worker when it is active | Closed by a tap, which focuses the app. One for each invite id for the life of the page.                                   |
