# System design: Dam-daman

This doc explains how the parts of Dam-daman work together. It covers which part owns each piece of state, how each flow runs, and what the system does when a step fails.

The design is split across five docs:

| Doc                                                 | Read it to                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| System design (this doc)                            | Understand the parts, the state machines, the flows and the error policy        |
| [Database design](database-design.md)               | See every table in D1 and in the Durable Objects, and the queries that use them |
| [Tech stack and project structure](tech-stack.md)   | See which tool, package and folder each part uses, and why                      |
| [Local development](../guides/local-development.md) | Run the whole game on your machine                                              |
| [System reference](system-reference.md)             | Look up types, messages, timers and services                                    |

The rules are in [the rules sheet](../game/rules.md). The code is the source of truth: when this doc and the code disagree, the code wins and this doc needs fixing.

## How to read the call graphs

Each flow has a diagram that shows who talks to whom. Under it, a call graph shows each step, what the step needs, and what happens when it fails:

```
-> step                       R: what the step needs   E: how it fails -> what happens
  -> a smaller step inside it
```

A failure gets one of three answers:

- retry: the failure is usually short, so the step runs again
- escape: the failure is expected and has a known answer, such as a rejected move or an empty page
- die: the failure is a bug in our own code, so nothing handles it and the call fails. Cloudflare may keep the object running

## Each piece of state has one owner

The backend is one Cloudflare Worker, three kinds of Durable Object, and a D1 database. A Durable Object (an "object" in this doc) is a small server with its own storage. It handles requests for one key, such as one user or one match.

```mermaid
flowchart LR
  subgraph Browser
    Web["Client<br/>apps/web"]
  end
  subgraph Cloudflare
    W["Worker"]
    U["User object<br/>one per user"]
    M["Matchmaker object<br/>one per mode and preset"]
    R["Room object<br/>one per match"]
    D1[("D1 database")]
  end
  Web -- "HTTPS: sign-in, history, friends" --> W
  Web -- "lobby socket" --> W
  Web -- "room socket" --> W
  W -- "forwards lobby socket" --> U
  W -- "forwards room socket" --> R
  W -- "users, sessions, friendships, history" --> D1
  W -- "friendsChanged, presence" --> U
  U -- "join, leave" --> M
  M -- "claim, unclaim, notifyMatch, release" --> U
  M -- "init" --> R
  U -- "init, for invites" --> R
  R -- "release" --> U
  R -- "match summary" --> D1
```

Every piece of state has exactly one owner. Other parts ask the owner and never keep their own copy.

| Part                | Owns                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/engine`   | Nothing. It is a set of pure rule functions that the client and the Room both run.                                                                                             |
| `packages/protocol` | The message schemas, the HTTP API contract and `RulesConfig`                                                                                                                   |
| Worker              | Nothing between requests. It checks sessions and routes sockets.                                                                                                               |
| User object         | The user's status, their lobby sockets, and the invites they sent                                                                                                              |
| Matchmaker object   | One waiting list                                                                                                                                                               |
| Room object         | The board, the turn, the clocks, the room sockets, and the rematch window                                                                                                      |
| D1                  | Users, sign-in accounts, sessions, friendships, and finished matches                                                                                                           |
| Friendships         | D1, two rows for each pair. The Worker writes both in one batch. The User object keeps no friend data: it only sends `friends:changed` to its sockets when the Worker says so. |
| Client              | Local settings, the guest flag, the path the player is building, and animation state                                                                                           |

Two rules follow from this table:

- The Room is the only judge of a move. The client runs the same engine to show hints, but the Room's answer always wins.
- The User object is the only part that changes a user's status. The Matchmaker and the Room ask it to change, and it can refuse.

There is one Matchmaker per mode and preset, such as `mm:16:klasik`, so six in total. The queue only pairs players with the same preset. With one object per preset, each waiting list stays a plain first-in, first-out list.

## State machines

### User status

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> queued: join the queue
  queued --> idle: leave the queue
  queued --> in_match: Matchmaker claims the user
  in_match --> queued: Matchmaker gives the user back
  idle --> inviting: send an invite to a friend
  inviting --> idle: invite declined, expired, cancelled or busy
  inviting --> in_match: invite accepted
  idle --> invited: receive an invite
  invited --> idle: decline, or every invite closes
  invited --> queued: join the queue
  invited --> accepting: accept an invite
  accepting --> in_match: inviter confirms
  accepting --> idle: invite already closed, and no other invite is held
  accepting --> invited: invite already closed, and another invite is held
  in_match --> idle: Room releases the user
```

A user who is not `idle` or `invited` gets no invites. When the friend is `queued`, `accepting`, `inviting` or `in_match`, the inviter sees the invite close with the reason `busy`, and the friend is not told.

A user who is `inviting` has one invite out, to a friend who has not answered yet. While A is `inviting`, A cannot join the queue. A cancels the invite first.

A user who is `invited` can hold several invites. To accept one declines the rest with the reason `accepted_elsewhere`. To join the queue declines all of them with the reason `declined`. While a user is `accepting`, a new invite is refused with `Busy`, and `queue:join`, another `invite:accept` and `invite:decline` of the invite being accepted are refused with `StatusConflict`. The user may still decline another invite they hold. A user leaves `accepting` only when the inviter gives a definite answer. If it answers with the room, the user is `in_match`. If it answers `InviteClosed`, the user drops that invite and goes back to `invited` when another invite remains, or to `idle` when none does. `closeInvite` for the invite being accepted does the same, because the inviter closes an invite before it calls `closeInvite`. If the call to the inviter fails for good, the user stays `accepting`, because the inviter may have accepted and lost the answer, and a user who went back to `invited` could queue while the inviter holds a room with their seat. The user's alarm asks again every 10 seconds, with the inviter and the invite saved next to `accepting`, until the inviter answers. The same alarm recovers a user whose object was evicted mid-accept. `acceptInvite` gives the same answer to a repeat, so asking again is safe.

A user who is `in_match` for a room that never started goes back to `queued`. This happens when the Matchmaker claimed the user, and then the opponent's claim failed ([Join the queue](#join-the-queue)). `unclaim(roomId)` is the only way to this arrow, and it works only for the room the Matchmaker claimed and only before `notifyMatch`.

`accepting` is internal. The client still sees `invited`. The [rule for calls between objects](#write-the-in-between-state-before-you-call-another-object) explains why this state exists.

The table lives in one pure function, `transition(current, event)` in `apps/worker/src/domain/user-status.ts`. It returns the next status, or `StatusConflict` with `current` and `wanted` for an event that has no arrow from the current status. Every change of status goes through it. A repeat of `claim` for the room the user already holds, and `moveRoom`, leave the status as `in_match`, so they do not use it. One arrow is not on the diagram: a user who is `invited` and receives another invite stays `invited`.

The User object keeps the room the user is in, next to `in_match`. `release(roomId)` and `moveRoom(oldId, newId)` do nothing when the user's room is not the one they name, so a late call from an old room cannot change a user who has moved on. `claim(roomId, key)` for the room the user already holds changes nothing and succeeds again. A claim for any other room, or from a user who is not `queued` on that key, is `StatusConflict`. `claim` answers with the user's own `PlayerCard`, built from the stored profile (or from D1 when there is none), so the Matchmaker can hand it to the opponent. A repeat answers with the same card. `notifyMatch(roomId, opponent)` saves the opponent next to `in_match` and sends `match:found` to every lobby socket, only while the user is in that match. A lobby socket that opens later is told from the saved match, so a `match:found` that nobody was listening for is not lost.

### Invite

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> accepted: invitee accepts
  pending --> declined: invitee declines
  pending --> expired: 30 seconds pass
  pending --> cancelled: inviter cancels, or the friend is busy
  accepted --> [*]
  declined --> [*]
  expired --> [*]
  cancelled --> [*]
```

The inviter's User object owns the invite. It handles accept, decline, cancel and expiry one at a time, so only the first of them can win.

An invite always has its invitee: `to` is the friend's `PlayerCard` from the moment it is written. It stays `pending` for 30 seconds, and the deadline is `expiresAt`.

### Room

```mermaid
stateDiagram-v2
  [*] --> waiting: init
  waiting --> playing: both players connect
  waiting --> closed: 20 seconds pass, match aborted
  playing --> ended: win, draw, resign, timeout, disconnect or abandoned
  ended --> closed: rematch window closes, or a player leaves
  ended --> closed: both press Rematch, players move to a new room
  closed --> [*]: storage deleted after 3 days
```

If a player never connects, the match ends as aborted after 20 seconds and nobody wins. The Room closes at once, with no rematch window, so both players are free to queue again. This covers a phone that drops right after the match is found.

A match that is just found opens with a "player versus player" scene over the match screen ([motion and sound](../game/motion-and-sound.md#opening-scene)). The client keeps in memory that a scene is due: when `match:found` arrives and the page is not in that room already, or when a game against the computer is picked. So a reload, a reconnect and a rematch skip it, although the server sends `match:found` again to a lobby socket that reopens. A match that will not start drops the scene, and its own screen shows.

While the match waits, the match screen shows both players and who is still missing, with a countdown after 5 seconds. What comes next depends on who was missing and on how this browser came to the match (`match/start.ts`):

- The opponent never joined a queued match: this player goes back to the lobby and into the queue with the same rules. The client sends `queue:join` once its status is `idle`, because the Room frees it a moment after the abort. Cancel stops it.
- The opponent never joined an invite: this player picks Invite again or Back to lobby.
- The client does not know how the match started, after a reload or in a rematch: this player picks Find a new match or Back to lobby.
- This player never connected: the same two buttons, with a message about the connection. The app never queues a player with a bad connection by itself.

### Turn

```mermaid
stateDiagram-v2
  state "Turn starts, the player's bank runs" as start
  state "DAM button lit" as dam
  state "Waiting for a move" as wait
  state "Turn ends" as done
  [*] --> start
  start --> dam: the other player missed a capture
  start --> wait: no DAM is due
  dam --> wait: player claims DAM and removes stones
  dam --> done: player moves instead, the DAM chance is gone
  wait --> done: player moves
  done --> [*]
```

Each player has a bank of time for the whole match, 5 minutes by default, and it runs only on their own turn. A move adds 5 seconds to the mover's bank, so a quick move can grow it past 5 minutes. A DAM claim adds nothing and does not reset the clock: the claim and the move after it are one turn, and only the move earns the increment. If the bank runs out in any state, the player whose turn it is loses by timeout.

A player who has not moved, claimed DAM or answered for 60 seconds of their turn is asked whether they are still there. They have 15 seconds to answer, and the bank keeps running. An answer, a move or a DAM claim ends the check, and the next one comes 60 seconds later. No answer loses the match, with the reason `abandoned`. The first turn and the first check each get 3.5 seconds more (`OPENING_MS`) for the opening scene, and those seconds never reach the bank. The Room skips the check while the player to move has no open socket, because the reconnect deadline covers that player.

## Flows

### Sign in

The Worker runs the OAuth code flow with PKCE (Proof Key for Code Exchange) and stores sessions in D1.

```mermaid
sequenceDiagram
  participant C as Client
  participant W as Worker
  participant P as Google or GitHub
  participant D as D1
  C->>W: GET /auth/:provider/start
  W-->>C: state cookie, redirect to provider
  C->>P: sign in
  P-->>C: redirect with code and state
  C->>W: GET /auth/:provider/callback
  W->>P: exchange code for token
  W->>P: fetch profile
  W->>D: find or create user, create session
  W-->>C: __Host-session cookie, redirect to /lobby
```

Failure handling:

```
-> GET /auth/:provider/start or /callback
  -> count the request against the client address   R: RateLimiter   E: RateLimited -> escape (429 on start, landing page on callback)
                                                                      E: RateLimitError (the binding failed) -> log, let the request through
```

```
-> GET /auth/:provider/callback
  -> decode the query { code, state }           E: `error` param -> OAuthFailed denied; ParseError -> OAuthFailed state_mismatch
  -> compare state and provider with the cookie                              E: OAuthFailed state_mismatch -> escape, landing page
  -> exchange the code for a token              R: HttpClient, OAuthConfig   E: ProviderUnavailable (network, timeout after 10 s, 429, 5xx) -> retry x2, then escape
                                                                             E: OAuthFailed token_exchange -> escape
  -> fetch and decode the profile               R: HttpClient                E: ProviderUnavailable -> retry x2, then escape
                                                                             E: ParseError -> escape as OAuthFailed profile
  -> require a verified email                                                E: OAuthFailed email_not_verified -> escape
  -> find or create the user by provider id     R: Db                        E: D1Failed -> retry x2, then escape 503
     new user: insert the users row with a username made from the email's local part, and the account, in one batch
                                                                             E: D1Failed unique users.username -> retry the batch with the next name (`name2` to `name5`, then a random 4 to 6 digit suffix), up to 20 tries, then die
     account found, users.username NULL: fill it the same way                E: D1Failed unique users.username -> next name, same limit
     link branch (a signed-in user): adds the account only, never a username
  -> create the session, store the token hash   R: Db, Random, Clock         E: D1Failed -> retry x2, then escape 503
  -> copy the profile into the User object      R: Db, UserNs                E: D1Failed -> log, finish the sign-in
                                                                             E: RpcFailed -> retry x2, then log and finish the sign-in
```

Every escape to the landing page is a redirect to `/?signin_error=<step>` that also clears the state cookie. The step is one of the `OAuthFailed` steps, `provider_unavailable`, or `rate_limited`. The state cookie is `Lax`, not `Strict`, because the callback is a redirect from another site. It lives 10 minutes and is cleared when the sign-in ends in a redirect.

Rate limits: `start` and `callback` share one allowance of 10 requests in 60 seconds for each client address (`cf-connecting-ip`). A normal sign-in uses two. The Worker counts the request with a Cloudflare Rate Limit binding (`SIGN_IN_LIMIT`) before it does anything else. Over the limit, `start` answers 429 with `{ "error": "RateLimited" }` and `Retry-After: 60`, and `callback` redirects to `/?signin_error=rate_limited`. Cloudflare counts each limit per location and does not make the count exact, so treat the limit as a brake on abuse and not as a precise quota. A request with no `cf-connecting-ip` (local dev) uses one shared key, `no-ip`. If the binding itself fails, the Worker logs `RateLimitError` and lets the request through, because a broken limiter must not block sign-in.

The code is good once, so a D1 failure retries the last two steps and never the code exchange. Those two steps are safe to run again: a repeat finds the account the first run made.

After the session exists, the callback reads the user's name and avatar from D1 and sends them to the User object with `setProfile`. This copy is refreshed at each sign-in. It is a convenience and not a step the sign-in depends on: if the call fails, the callback logs it and sends the player on to `/lobby`, and the User object loads the profile from D1 the first time it needs one and has none.

A new user gets a username in the same batch as the `users` row ([the generation rules](database-design.md#migration-0002_friendssql-the-username-and-the-friendships)). A user who signed in before usernames existed has none, and the first sign-in after the migration fills it, using the email of the account that signed in. Linking a provider to a signed-in user never generates one. A dev sign-in builds the username the same way from the dev name.

The user is found by provider and provider user id, never by email alone. If the provider id is new and the request carries a valid session cookie, the callback links that provider to the signed-in user, adding an `accounts` row and no `users` row. Otherwise it creates a user and an account in one batch. The provider's access token is used to read the profile and is never stored.

### Sign out

`POST /auth/logout` signs the player out. The Sign out button on the Account screen in Settings asks first, in a modal dialog whose focus starts on "Stay signed in", so a stray tap or Enter keeps the session. The cookie is `SameSite=Lax`, so a cross-site page cannot send it with a POST.

```
-> POST /auth/logout
  -> decode the session cookie                                 (no cookie or not a token: skip the delete)
  -> delete the session row by token hash       R: Db, Digest  E: D1Failed -> retry x1, then escape 503
  -> 204 with the cookie expired
```

A request with no cookie, or with a cookie that is not a token, still gets 204 and an expired cookie. After sign-out the old cookie finds no row, so `/api/me` and the socket upgrade answer 401.

### Delete account

`DELETE /api/me` deletes the signed-in player's account. The Delete account row on the Account screen in Settings asks first, in a modal dialog whose focus starts on Cancel. [The decision record](../decisions/account-deletion.md) explains the choices, and [Account deletion](database-design.md#account-deletion) lists what each store loses.

```
-> DELETE /api/me
  -> check the session                          R: Db        E: NotSignedIn -> escape 401
  -> check the Origin header                                 E: BadOrigin -> escape 403
  -> ask the User object if it can close        R: UserNs    E: InMatch (in_match or accepting) -> escape 409, still signed in
                                                             E: RpcFailed -> retry x2, then escape 503
  -> delete every session row of the user       R: Db        E: D1Failed -> retry x1, then escape 503
  -> expire the cookie
  -> close the User object                      R: UserNs    E: InMatch -> escape 409, signed out, account kept
                                                             E: RpcFailed -> retry x2, then escape 503
    -> check the status again                                E: InMatch
    -> close every lobby socket (1000)          (before any call, so no tab can act while the calls wait)
    -> queued: leave the Matchmaker             R: MatchmakerNs  E: RpcFailed -> retry x2, then fail
      -> check the status again                              E: InMatch (a claim landed while leave waited)
    -> inviting: cancel the invite; invited: decline every invite
    -> remove the alarm, delete all storage
  -> delete the users row                       R: Db        E: D1Failed -> retry x1, then escape 503
                                                (cascade: accounts, match_players)
  -> close the User object again                R: UserNs    E: RpcFailed, InMatch -> log, still 204
                                                (a socket upgrade that passed its session check before the delete)
  -> 204
```

The sessions go first, so a tab whose socket the User object closes cannot open a new one: its reconnect gets 401 and it stops, as after a sign-out. Every step is safe to run twice. A failure after the sessions are gone leaves the player signed out with the account still there, and they sign in and delete again. The tab that deleted goes to the landing page, which shows "Your account was deleted." once.

### Friend requests

A player finds another by exact username (`GET /api/users/search`, which answers the `relation`), sends a request, and the other accepts or declines. The Friends screen shows both sides. Each pair is two rows of `friendships`, written in one batch ([the table](database-design.md#migration-0002_friendssql-the-username-and-the-friendships)). A write tells the other user's object, which tells its open tabs to fetch again.

```
-> POST /api/friends/requests { userId }
  -> check the session                          R: Db        E: NotSignedIn -> escape 401
  -> check the Origin header                                 E: BadOrigin -> escape 403
  -> count the request against the user         R: SearchLimiter  E: RateLimited -> escape 429
  -> the user exists and is not the caller                   E: NotFound -> escape 404
  -> read the caller's row for that user        R: Db
    friends  -> E: AlreadyFriends -> escape 409
    outgoing -> nothing to write, 204, no notice
    incoming -> accept it (below)
    none     -> count outgoing and friends of the caller     E: FriendLimit -> escape 409
             -> batch: insert (me, other, outgoing) and (other, me, incoming)
                                                             E: D1Failed -> retry x1, then escape 503
  -> tell the other user                        R: UserNs    E: RpcFailed -> retry x2, then log, still 204
    -> User.friendsChanged                      send `friends:changed` to every lobby socket

-> POST /api/friends/requests/:userId/accept
  -> session, Origin
  -> the caller's row is incoming                            E: NotFound -> escape 404
  -> both users have fewer than 200 friends                  E: FriendLimit -> escape 409
  -> batch: set both rows to friends                         E: D1Failed -> retry x1, then escape 503
  -> tell the other user

-> DELETE /api/friends/requests/:userId       delete both rows that are outgoing or incoming; a friend stays
-> DELETE /api/friends/:userId                delete both rows that are friends; a pending request stays
  -> a delete that finds no row is 204 and tells nobody; one that deletes tells the other user

-> GET /api/friends/:userId/stats
  -> the caller's row is friends                             E: NotFriends -> escape 403
  -> the friend's record, and the caller's record against them, without aborted matches
```

The client fetches `GET /api/friends` when the Friends screen opens, after each of its own writes, and when the lobby socket sends `friends:changed` or comes back after a drop. The Worker never tells the player who made the write. Removing a friend closes nothing else: a match or an invite in progress goes on.

### Friends and presence

Each friend shows as `online`, `in_match` or `offline`, and whether they can take an invite now (`invitable`). The Worker asks each friend's User object when it builds the list, and the client asks again on a timer. Nothing is pushed.

```
-> GET /api/friends
  -> list the friends and requests              R: Db        E: D1Failed -> retry x1, then escape 503
  -> for each friend, at most 10 at a time      R: UserNs
    -> User.presence                            one try, no retry, 2 seconds at most
         read the stored status                 R: UserStorage
         read the open lobby sockets            R: Sockets   `sockets.all`: closed ones are not listed
         -> presenceOf(status, hasSockets)      pure
    E: RpcFailed, a defect or the timeout -> log, show that friend as { offline, invitable: false }
  -> 200 { friends (with presence), incoming, outgoing }
```

| Open sockets | Status                            | `presence` | `invitable` |
| ------------ | --------------------------------- | ---------- | ----------- |
| none         | any                               | `offline`  | false       |
| some         | `in_match`                        | `in_match` | false       |
| some         | `idle`, `invited`                 | `online`   | true        |
| some         | `queued`, `inviting`, `accepting` | `online`   | false       |

`presence()` reads and writes nothing. A claim that went stale and has not expired yet still shows as `in_match` until the alarm clears it. A friend whose object fails, dies or takes longer than 2 seconds is shown as offline and the list still succeeds, so presence never fails a list and one slow object does not hold it up.

The client fetches the list again every 20 seconds while the Friends screen or the lobby's "Friends online" panel is on screen and the page is visible, and when the window gets focus or the tab becomes visible again. The two never show together, so one poll runs at a time. The panel lists up to 5 friends who are online or in a match, online first.

Why pull and not push:

- `webSocketClose` does nothing today, so no event says when a player goes offline.
- A push on each change would need a D1 read of the player's friends every time, and a call to each friend's object.
- A push would wake the objects of offline friends only to tell them nothing.

The cost of a pull is a delay of at most one poll (20 seconds). One fetch is one RPC for each friend, and an object that is asleep is woken for that call: friends lists are capped at 200 and the poll only runs while the screen is open.

### Open a socket

The client opens two sockets:

- The lobby socket, `/ws/lobby`, goes to the user's User object. For a signed-in player it stays open while the app is open. A guest opens no lobby socket. It carries no traffic during a match, so the client pings it every 30 s and reconnects when no frame answers in 10 s. `layerDurableObject` sets the Hibernation API auto-response (`ping` to `pong`) on every upgrade, so the ping never reaches `webSocketMessage` and never counts as a bad message.
- The room socket, `/ws/room?id=rm_…`, goes to the Room. It stays open on the match and result screens.

```
-> GET /ws/lobby or /ws/room?id=
  -> check the Origin header                    E: BadOrigin -> escape 403
  -> hash the session cookie, look it up        R: Db, Clock   E: NotSignedIn -> escape 401
    -> fewer than 7 days left: extend the row   R: Db          E: D1Failed -> log, keep the session
  -> count the upgrade against the user         R: SocketLimiter   E: RateLimited -> escape (101, then close 4029)
                                                                     E: RateLimitError (the binding failed) -> log, let the upgrade through
  -> decode the room id (room socket only)                     E: ParseError -> escape 400
  -> forward the upgrade without Cookie, with x-user-id   R: UserNs or RoomNs   E: RpcFailed -> retry x2, then escape 502
```

Rate limits on sockets: the Worker counts each upgrade, lobby and room together, against the user with a Cloudflare Rate Limit binding (`SOCKET_LIMIT`): 60 upgrades in 60 seconds. The count comes after the session check, because the limit is for each user. A browser hides the status of a refused upgrade, so the Worker does not answer 429. It accepts the upgrade and closes the socket at once with code 4029 and the reason "too many connections". Every reconnect counts, so the client does not retry after 4029: the lobby shows "You opened too many connections. Wait a minute, then reload the page.", and the match screen shows the same. If the binding fails, the Worker logs `RateLimitError` and lets the upgrade through.

The lobby socket goes to `UserNs.fetch(userId, request)`, with the user id from the session: no request parameter names it. A failed call answers 502 with `{ "error": "UserUnavailable" }`, and a failed room call answers 502 with `{ "error": "RoomUnavailable" }`. Then the User object takes the upgrade:

```
-> GET /ws/lobby                                (User object)
  -> clear a stale claim                        R: UserStorage, Clock   E: StorageFailed -> die
  -> accept the socket, with no tag             R: Sockets
  -> send lobby:status to this socket           R: UserStorage, Sockets   E: StorageFailed -> die
  -> in_match with a saved opponent: send match:found to this socket   R: UserStorage, Sockets   E: StorageFailed -> die
```

`lobby:status` carries the status (`accepting` shows as `invited`), the stored `invitesIn`, and `inviteOut` for the invite that is still pending, or null. A claim, an unclaim and a release send `lobby:status` again to all of the user's sockets, and so does each change the queue and invite flows make. A repeated `claim` sends nothing.

A user who is `in_match` with a saved opponent gets `match:found` again, right after `lobby:status`, on a socket that connects. The user may have opened no lobby socket when the Matchmaker sent the first one.

The Worker addresses the User object by the user id from the session, so the object needs no header to know whose it is. The Room reads `x-user-id` to find the player's seat, and trusts it because only the Worker can reach the Room. The Worker sets it from the session and replaces any value the client sent, on both sockets. Both sockets remove the `Cookie` header, so the session token never reaches the Room or the User object. The headers the upgrade needs (`Upgrade`, `Connection`, `Sec-WebSocket-*`) stay. The checks run in this order, and a request that fails one never reaches the next: a socket from another origin or with no `Origin` gets 403 before any D1 query, and a socket with no valid session gets 401 before any call to the Room or the User object.

A user can have several lobby sockets, one for each tab. The Room allows one socket per seat. A second socket for the same seat replaces the first, and the first closes with code 4001 ("opened in another tab"). A socket from a user who holds no seat closes with code 4003.

The client adds a rule before the socket opens, so two tabs of one browser do not fight over the seat. The match screen asks the other tabs over `BroadcastChannel("damdaman-match")` whether one already plays the room. A tab that gets no answer within 150 ms plays and connects. A tab that does hear one shows "This match is open in another tab." with a "Play here instead" button, opens no socket and sends no moves. The button takes the match over: the other tab turns into the message and closes its socket. The channel reaches only tabs of one browser, so a second device still ends in the Room's rule above: the later socket wins and the first closes with 4001. The server stays the authority.

### Join the queue

```mermaid
sequenceDiagram
  participant A as Player A
  participant UA as User object A
  participant MM as Matchmaker mm:16:klasik
  participant UB as User object B
  participant R as Room
  A->>UA: queue:join
  UA->>UA: status = queued
  UA->>MM: join(A)
  Note over MM: B was already waiting, so B is first
  MM->>UB: claim(roomId, key)
  UB-->>MM: ok, status = in_match, B's card
  MM->>UA: claim(roomId, key)
  UA-->>MM: ok, status = in_match, A's card
  MM->>R: init(setup, seats, firstSeat)
  MM->>UA: notifyMatch(roomId, B's card)
  MM->>UB: notifyMatch(roomId, A's card)
  UA-->>A: match:found
```

The Matchmaker, and not the Room, sends the `notifyMatch` calls. It already holds both cards, because each `claim` answers with the claimed user's own card, so the Room needs no way to reach the User object. The notices go out after `Room.init` has succeeded, so a player never hears of a room that does not exist.

The `claim` step makes the queue safe. The Matchmaker asks each User object to move from `queued` to `in_match`, and names its own key in the call: `claim(roomId, key)`. The User object says no unless it is `queued` on that same key. If a user left the queue a moment earlier, their User object says no. A stale entry in the list says no too: a user can stay in an old list after a failed `leave`, or after a `join` that the User object retried following a failure, and may queue on another Matchmaker meanwhile. The Matchmaker then drops only that user and keeps the other at the front of the list.

The Matchmaker claims the first user before the second. When the second user's claim fails, the first user is `in_match` for a room that will never exist. The Matchmaker calls `unclaim(roomId)` on the first user, who goes back to `queued`, and the first user stays at the front of the list. `release` would send the user to `idle`, but the list still holds them, and they never asked to leave.

The Matchmaker runs one pairing loop at a time. A `join` that arrives while the loop waits on a claim only adds to the list, and returns. The loop reads the list again at each round, so it picks that user up. The list and the flag that marks the running loop change together under one lock, so no `join` falls between the loop's last look at the list and the loop's end.

Seat A goes to the player who waited longest. `firstSeat` is drawn at random, once, before the first `init` call, so a repeated `init` carries the same arguments. The setup comes from the mode and the preset in the Matchmaker's key: `presetRules(preset, mode)` with the preset's name.

A claim can leave a user `in_match` for a room that never gets its notices: the claim's answer was lost, an `unclaim` or `release` failed, or the Matchmaker was evicted after the claim and before `notifyMatch`. The User object clears this with its alarm. `claim` saves `claimedAt` and sets the alarm to `claimedAt` and 30 seconds, so the deadline is not stored apart from `claimedAt`. When the alarm fires, a user who is `in_match` with no saved opponent, 30 seconds or more after `claimedAt`, goes to `idle` through `transition(release)`, and every tab gets `lobby:status`. A match that `notifyMatch` announced is not touched. The same check is lazy too: every handler and every call from another object that branches on the status reads it through one helper that runs the check first (a lobby socket connecting, every lobby message handler, and every call from another object), so an event that arrives before a late alarm sees the same status. The alarm and the lazy check both run `expireStaleClaim`, which is safe to repeat.

Known limit: the Room can exist while a player never got `match:found`. `notifyMatch` failed for good, or the Matchmaker was evicted after `Room.init`. That player expires to `idle` after 30 seconds, when the User alarm fires, while the Room still holds their seat. The Room's start deadline ends that room, as aborted, 20 seconds after `init`, and closes it.

Failure handling:

```
-> queue:join { mode, preset }                  (User object)
  -> decode the message                         E: ParseError -> escape, error message
  -> clear a stale claim                        R: UserStorage, Clock   E: StorageFailed -> die
  -> transition(joinQueue): status idle or invited   E: StatusConflict -> escape, error message
  -> write status queued, with mode and preset  R: UserStorage
  -> empty invitesIn                            R: UserStorage
  -> UserX.declineInvite(inviteId, userId, declined) for each held invite   R: UserNs   E: RpcFailed -> retry x2, then log
  -> MatchmakerNs.join(mmKey(mode, preset), userId)   R: MatchmakerNs   E: RpcFailed -> retry x2, then set idle and escape, error message
  -> push lobby:status to every tab             R: Sockets
```

`queue:join` from `invited` also declines every invite the user holds, with the reason `declined`. After `queued` is written, the User object empties its `invitesIn`, then calls `UserA.declineInvite(inviteId, userId, declined)` for each invite (`RpcFailed -> retry x2, then log`: that invite expires on its own), then calls the Matchmaker.

If the join fails for good, the User object sets `idle` only when the user is still `queued` on the same key. A user who was claimed meanwhile is in a match, and one who left and queued elsewhere is not this join's to reset.

```
-> queue:leave                                  (User object)
  -> decode the message                         E: ParseError -> escape, error message
  -> clear a stale claim                        R: UserStorage, Clock   E: StorageFailed -> die
  -> transition(leaveQueue): status queued      E: StatusConflict -> escape, error message
  -> write status idle                          R: UserStorage
  -> MatchmakerNs.leave(key, userId)            R: MatchmakerNs   E: RpcFailed -> retry x2, then log
  -> push lobby:status to every tab             R: Sockets

-> User.claim(roomId, key)                      (User object, called by the Matchmaker)
  -> load the user's own card                   R: Profiles   E: D1Failed -> retry x1, then die
  -> clear a stale claim                        R: UserStorage, Clock   E: StorageFailed -> die
  -> transition(claim), and require the queue to be key   E: StatusConflict -> escape, the Matchmaker drops the user
  -> write status in_match, roomId, claimedAt   R: UserStorage, Clock
  -> push lobby:status to every tab             R: Sockets

-> Matchmaker.join(userId)                      (Matchmaker)
  -> add to the waiting list, once              R: QueueStorage
  -> start the pairing loop, unless one runs or fewer than 2 wait
  -> pair the first two, until fewer than 2 wait   (one loop at a time)
    -> newRoomId, firstSeat                     R: Random
    -> User.claim(roomId, key) for the first user    R: UserNs   E: StatusConflict -> drop that user, next round; RpcFailed -> retry x2, then drop that user, next round
    -> User.claim(roomId, key) for the second user   R: UserNs   E: StatusConflict -> unclaim the first, drop the second, next round; RpcFailed -> retry x2, then the same
    -> Room.init(roomId, setup, seats, firstSeat)    R: RoomNs   E: RpcFailed -> retry x2, then release both, remove both, die
    -> remove both from the list
    -> User.notifyMatch(roomId, opponent) for each   R: UserNs   E: RpcFailed -> retry x2, then log (the lobby socket sends match:found again)

-> Matchmaker.leave(userId)                     (Matchmaker)
  -> remove from the waiting list               R: QueueStorage   (a user who is not in it: nothing)
```

A `claim` whose card load fails is retried once and then dies. The Matchmaker sees `RpcFailed`, retries twice, and drops that user. The user stays `queued` and can leave.

When `Room.init` still fails after the retries, the Matchmaker releases both users, so they are `idle` again, removes both from the list, and dies. The `join` call that ran the loop fails, and its caller sees `RpcFailed`. The loop's flag resets, so the next `join` pairs again. A `join` that the User object retries after such a failure may add a user who is `idle` already. That entry is harmless: the next claim for it says `StatusConflict`, and the Matchmaker drops it.

Known limit: a `queue:leave` whose `leave` call to the Matchmaker fails and is retried after the same user joined the same queue again can remove the new entry. The user then stays `queued` with no list entry until they leave. No user is paired twice.

### Invite a friend

A player invites a friend straight to a match. Only friends can be invited: the friends list offers "Invite to play" for a friend who can take an invite now (`invitable`, from [Friends and presence](#friends-and-presence)), and the friend answers in a dialog with a 30-second countdown.

```mermaid
sequenceDiagram
  participant A as Player A
  participant UA as User object A
  participant B as Player B
  participant UB as User object B
  participant R as Room
  A->>UA: invite:send(to B, setup)
  UA->>UA: B is a friend, invite pending for B, status inviting, alarm in 30 s
  UA->>UB: deliverInvite
  UA-->>A: lobby:status (inviteOut.to is B)
  UB-->>B: invite:received
  B->>UB: invite:accept
  UB->>UB: status accepting
  UB->>UA: acceptInvite(inviteId, B)
  UA->>UA: invite accepted, status in_match
  UA->>R: init(setup, seats, firstSeat)
  UA-->>A: match:found
  UA-->>UB: roomId
  UB->>UB: status in_match
  UB-->>B: match:found
```

B sees the invite in a dialog over whatever screen B is on, including the tutorial and a game against the computer (the server sees those players as `idle`), and an online match's result screen once the rematch window has closed (the player is `idle` again). The dialog shows the oldest invite B holds, and the next one when that closes. Its countdown starts from `expiresAt` minus B's clock, read once when the invite arrives, and is capped at 30 seconds, so a gap between the clocks can only shorten it. Escape declines.

If B has no lobby socket open, `deliverInvite` still succeeds and the invite expires after 30 seconds. The server does not check presence: the client offers "Invite to play" only for an `invitable` friend.

Failure handling:

```
-> invite:send { to, setup }                    (User object A)
  -> decode, check the setup fits its mode      E: ParseError -> escape (a bad setup counts as a bad message)
  -> rate limit (InviteLimiter)                 R: InviteLimiter   E: RateLimited -> escape (error reply)
  -> load A's own card                          R: Profiles   E: D1Failed -> retry x1, then die
  -> Friends.areFriends(A, to)                  R: Db         E: NotFriends -> escape (error reply, also for a send to yourself)
                                                              E: D1Failed -> retry x1, then die
  -> Profiles.load(to)                          R: Db         E: D1Failed -> retry x1, then die
  -> clear a stale claim                        R: UserStorage, Clock
  -> transition(createInvite)                   E: StatusConflict -> escape (the sender hears why)
  -> set the deadline, now + 30 s, and the alarm R: UserStorage, Alarm, Clock
  -> store the invite for `to` with the friend's card, status inviting   R: UserStorage, Random
  -> UserB.deliverInvite(invite)                R: UserNs   E: Busy -> close the invite as busy (A is idle, A's tabs hear invite:closed)
                                                            E: RpcFailed -> retry x2, then expire the invite, and tell B in case the call arrived
  -> send lobby:status with inviteOut           R: Sockets

-> deliverInvite(invite)                        (User object B)
  -> clear a stale claim                        R: UserStorage, Clock
  -> if B already holds this invite, return
  -> require status idle or invited             E: Busy -> escape (queued, inviting, accepting and in_match are all Busy)
  -> store the invite, status invited           R: UserStorage
  -> send invite:received                       R: Sockets
  -> send lobby:status                          R: Sockets

-> invite:accept { inviteId }                   (User object B)
  -> clear a stale claim                        R: UserStorage, Clock
  -> require the invite in B's list             E: InviteClosed expired -> escape (the sender gets invite:closed)
  -> transition(acceptInvite)                   E: StatusConflict -> escape
  -> write status accepting, with the inviteId, the inviter and retryAt = now + 10 s   R: UserStorage, Clock
  -> set the alarm                              R: Alarm
  -> ask A until it answers (the alarm asks again at retryAt)
    -> UserA.acceptInvite(inviteId, B)          R: UserNs   E: RpcFailed -> retry x2, then keep accepting, move retryAt, escape with an error message
                                                            E: InviteClosed -> leave accepting (below)
    -> on { roomId, opponent }, if B is still accepting this invite
      -> write status in_match, with the roomId and A's card as the opponent   R: UserStorage
      -> empty invitesIn, keeping the other invites to decline   R: UserStorage
      -> set the alarm                          R: Alarm
      -> send match:found                       R: Sockets
      -> send lobby:status                      R: Sockets
      -> UserX.declineInvite(inviteId, B, accepted_elsewhere) for each other invite   R: UserNs   E: RpcFailed -> retry x2, then leave that invite to expire
    -> on InviteClosed, if B is still accepting this invite
      -> drop the invite, status invited while B holds another invite, idle if none   R: UserStorage
      -> send invite:closed                     R: Sockets  (nothing is sent if closeInvite did it first)
      -> send lobby:status                      R: Sockets

-> acceptInvite(inviteId, B)                    (User object A, one call at a time)
  -> load A's own card                          R: Profiles   E: D1Failed -> retry x1, then die
  -> clear a stale claim                        R: UserStorage, Clock
  -> find the invite
    -> if it is accepted for B                  (a repeat)
      -> if A is in that room, answer { roomId, opponent: A's card }
      -> if A is still inviting for it (a crash before the room was confirmed)
        -> Room.init(same arguments)            R: RoomNs   E: RpcFailed -> retry x2, then write invite cancelled, set A idle, escape InviteClosed cancelled
        -> write status in_match                R: UserStorage
        -> send match:found to A                R: Sockets
        -> answer the room
      -> otherwise                              E: InviteClosed -> escape (A left the room, or B is not the invitee)
    -> otherwise require invite pending         E: InviteClosed -> escape (expiresAt passed: expire it first, InviteClosed expired)
  -> require B is the invitee and A inviting    E: InviteClosed -> escape
  -> newRoomId, firstSeat                       R: Random
  -> write invite accepted with the room and firstSeat   R: UserStorage
  -> clear the invite's deadline                R: Alarm
  -> Room.init(roomId, setup, seats, firstSeat) R: RoomNs   E: RpcFailed -> retry x2, then write invite cancelled, set A idle, tell A's tabs, escape InviteClosed cancelled
  -> write status in_match with B's card as the opponent   R: UserStorage
  -> send match:found to A                      R: Sockets
  -> send lobby:status                          R: Sockets
  -> answer { roomId, opponent: A's card }
```

The row is what the outcomes race on, so `acceptInvite` writes it accepted before anything else. A's own status becomes `in_match` only after `Room.init` succeeded, so a lobby tab that connects while the room starts never hears of a room that may not exist. A cancel, an expiry or a decline that arrives meanwhile finds the row accepted: it does nothing and sends nothing, because an accepted invite has no close reason. A second `acceptInvite` that arrives while the first waits queues behind it and sees how it ended. An invitee who asks again after A left the room gets `InviteClosed`, so a late retry never puts B into a finished room. Those answers say `expired`: B only needs to hear that the invite is over. When `Room.init` fails for good, A cancels the invite, but the failed answers do not prove the room does not exist: a Room that was created whose reply was lost lingers until the Room's start deadline ends it.

A creates an invite only from `idle`, and every invite A sent stays under A's User object. The invite's deadline is written before the invite, so an invite that a crash left half written still expires. A second `invite:send` while A is `inviting` fails with `StatusConflict`, so A has one open invite at a time. A is `inviting` before the call to B starts: the [in-between state](#write-the-in-between-state-before-you-call-another-object) refuses a second send, a `queue:join` and the rest while the call waits.

An invite lasts 30 seconds (`INVITE_ANSWER_MS`), and its one deadline is on A's alarm. A friend who is not a friend of A, or A themselves, is `NotFriends`: the sender gets an `error` message with `tag: "NotFriends"`, A stays `idle`, and nothing is stored or delivered. A friend who is busy closes the invite with the reason `busy`: A is `idle` again, and A's tabs hear `invite:closed`. If A's call to B's User object still fails after the retries, A expires the invite and tells B with `closeInvite`, because the call may have arrived and only its answer been lost. The sender hears `invite:closed` with `expired`.

Cancel and expiry:

```
-> invite:cancel { inviteId }                   (User object A)
  -> clear a stale claim                        R: UserStorage, Clock
  -> require the invite pending                 E: InviteClosed -> escape (the sender gets invite:closed with the reason)
                                                E: InviteTaken -> escape, and nothing is sent: the invite is accepted, and the sender has match:found
  -> write invite cancelled, status idle        R: UserStorage
  -> clear the invite's deadline                R: Alarm
  -> UserB.closeInvite(inviteId, cancelled)     R: UserNs   E: RpcFailed -> retry x2, then leave B's copy to fail on accept with InviteClosed
  -> send invite:closed to A                    R: Sockets
  -> send lobby:status                          R: Sockets

-> alarm()                                      (User object A or B)
  -> read the invites                           R: UserStorage, Clock
  -> for each pending invite whose expiresAt is at or before now (whichever deadline fired)
    -> write invite expired, status idle
    -> UserB.closeInvite(inviteId, expired)     R: UserNs   E: RpcFailed -> retry x2, then leave B's copy to fail on accept with InviteClosed
    -> send invite:closed to A                  R: Sockets
  -> for each pending invite that is not due, write its deadline again   R: UserStorage   (repairs one that a crash left stale)
  -> clear the deadlines at or before now that are left   R: UserStorage   (their invites closed)
  -> expireStaleClaim                           R: UserStorage, Clock
  -> if B is accepting and retryAt has come
    -> ask A again, as in invite:accept         R: UserNs   E: RpcFailed -> log (retryAt moved, the next alarm asks again)
  -> set the alarm to the earliest of the invite deadlines, the claim deadline and retryAt, or remove it   R: Alarm

-> closeInvite(inviteId, reason)                (User object B)
  -> clear a stale claim                        R: UserStorage, Clock
  -> if B does not hold the invite, return
  -> remove it from B's list                    R: UserStorage
  -> if B is accepting this invite, set B invited while it holds another invite, idle if none (A answers InviteClosed anyway)
  -> if B is not accepting this invite, set B idle if no invites remain and B is invited
  -> send invite:closed to B                    R: Sockets
  -> send lobby:status                          R: Sockets
```

The alarm goes by the invite, not by the deadline that fired: a deadline whose invite closed does nothing, and a pending invite past its `expiresAt` expires whichever deadline is left, so a crash between the send step's writes cannot strand an invite. `closeInvite` is safe to repeat. `closeInvite` is how B learns that A closed the invite. The `busy` close in the send step skips `closeInvite`, because the busy user never held the invite. An expire after a failed delivery runs the same steps as the alarm, `closeInvite` included.

The first outcome to reach A's object wins, and the invite's row is what they race on: every close writes the row first and does nothing when the row is not `pending`. An accept that arrives after `expiresAt` expires the invite first, even when the alarm has not fired yet, so it always loses. An accept that finds the invite expired, and an accept for a copy that `closeInvite` already removed, both end with `invite:closed` and the reason `expired` for B. Closed invites stay in `invitesOut` for an hour after their `expiresAt`, and are dropped the next time the list is written. A copy in `invitesIn` that nobody answered is dropped the same way.

Decline:

```
-> invite:decline { inviteId }                  (User object B)
  -> clear a stale claim                        R: UserStorage, Clock
  -> require the invite in B's list             E: InviteClosed -> escape (the sender gets invite:closed with expired)
  -> refuse the invite B is accepting           E: StatusConflict -> escape
  -> remove it from B's list, set B idle if no invites remain and B is invited   R: UserStorage
  -> UserA.declineInvite(inviteId, B, declined) R: UserNs   E: RpcFailed -> retry x2, then leave A's invite to expire

-> declineInvite(inviteId, B, reason)           (User object A)
  -> clear a stale claim                        R: UserStorage, Clock
  -> if the invite is not pending, or B is not its invitee, do nothing
  -> close the invite with the reason, set A idle   R: UserStorage
  -> send invite:closed                         R: Sockets
```

Joining the queue and accepting another invite call the same `declineInvite`, with the reasons `declined` and `accepted_elsewhere`. A repeat finds the invite closed and does nothing.

### Write the in-between state before you call another object

A Durable Object handles one event at a time only while it is not waiting on someone else. When it awaits a call to another object, a new event can start in the same object. The diagram shows the bug this causes if B's User object does not save `accepting` first:

```mermaid
sequenceDiagram
  participant B as Player B
  participant UB as User object B
  participant UA as User object A
  B->>UB: invite:accept
  UB->>UA: acceptInvite (UB now waits)
  B->>UB: queue:join (runs while UB waits)
  UB->>UB: status still invited, so queue:join succeeds
  UA-->>UB: accepted, roomId
  Note over UB: B is now queued and in a match at once
```

So every handler that calls another object follows three steps:

1. Write the in-between state to storage, such as `accepting`.
2. Call the other object.
3. Write the final state.

An event that arrives during step 2 sees the in-between state and refuses. In the example, `queue:join` sees `accepting` and fails with `StatusConflict`.

A call that only reads, or that the other side can safely receive twice, needs no in-between state.

### Play a turn

The client builds the whole path point by point and shows the preview. When the player presses Play, the client sends the full path in one message. The Undo button removes the last point from the path the player is building. It never undoes a move the Room accepted.

```mermaid
sequenceDiagram
  participant A as Player A
  participant R as Room
  participant B as Player B
  A->>R: game:turn(seq 41, path)
  R->>R: check seat, status, seq
  R->>R: engine applyTurn
  R->>R: save state, seq 42, new deadline
  R-->>A: game:turn_played(seq 42)
  R-->>B: game:turn_played(seq 42)
```

Failure handling:

```
-> game:turn { seq, path }                      (Room)
  -> decode the message                         E: ParseError -> escape, game:rejected
  -> find the seat for this socket              R: Sockets       E: NoSeat -> escape, no reply (the socket is closing, 4003)
  -> require status playing                     E: NotPlaying -> escape, game:rejected
  -> require seq to match                       E: StaleSeq -> escape, game:rejected
  -> Engine.applyTurn(state, turn)              E: IllegalTurn -> escape, game:rejected
  -> in one storage transaction                 R: RoomStorage   E: StorageFailed -> die
    -> save the state, seq + 1, the mover's bank = deadline - now + increment (on the first move, at most a full bank before the increment), deadline = now + the next seat's bank
    -> restart the still-there ask at now + 60 s
    -> add the turn to the moves table
  -> set the alarm to the earliest deadline     R: Alarm, Clock
  -> send game:turn_played to both seats        R: Sockets
  -> if the game is over, end the match
```

Every game action carries the `seq` the client last saw. The Room rejects an action with an old `seq`. A double tap, or a tap made before the last update arrived, can then never apply twice.

When a player receives a draw offer and plays a turn, the offer is dropped.

The turn deadline row and `turn_deadline` change in the same transaction, and the alarm is set again right after it. [Timers fire from one alarm](#timers-fire-from-one-alarm) says what happens when the deadline passes.

### Resign and draw offers

Each of these checks the seat, the status `playing` and the `seq` first, like a turn, and rejects the same way. Each accepted action bumps `seq` by 1 and tells both seats.

```
-> game:resign { seq }                          (Room)
  -> end the match: the other seat wins, reason resign

-> game:offer_draw { seq }
  -> if an offer is pending, do nothing and send nothing
  -> save draw_offer = this seat, seq + 1       R: RoomStorage   E: StorageFailed -> die
  -> send game:draw_offered to both seats

-> game:answer_draw { seq, accept }
  -> if no offer is pending, or this seat made it, do nothing and send nothing
  -> accept: end the match as a draw, reason agreed
  -> decline: clear draw_offer, seq + 1, send a room:snapshot to both seats (the protocol has no decline message)
```

### Claim DAM

```
-> game:claim_dam { seq, points }               (Room)
  -> decode, find the seat, require playing, require seq
  -> Engine.claimDam(state, seat, points)       E: IllegalDam -> escape, game:rejected
  -> in one storage transaction, save state and seq + 1, and restart the still-there ask   R: RoomStorage   E: StorageFailed -> die
  -> set the alarm to the earliest deadline     R: Alarm
  -> send game:dam_claimed to both seats
  -> if the other player has no stones left, end the match
```

`points` must name exactly as many stones as DAM removes: `damPenalty`, or fewer if the other player has fewer stones left. Every point must hold one of the other player's stones. The turn deadline does not change.

### Still-there check

```
-> afk_ask deadline passes                      (Room alarm)
  -> if the match is not playing, drop the row
  -> if the seat to move has no open socket, move the ask 60 s later
  -> in one storage transaction: afk_ask out, afk_answer = now + 15 s in, seq + 1   R: RoomStorage   E: StorageFailed -> die
  -> send game:afk(seat, deadline) to both seats

-> game:present {}                              (Room)
  -> if the match is not playing, or the sender is not the seat to move, do nothing and send nothing
  -> if no afk_answer row is waiting, do nothing and send nothing
  -> in one storage transaction: afk_answer out, afk_ask = now + 60 s in, seq + 1   R: RoomStorage   E: StorageFailed -> die
  -> set the alarm to the earliest deadline
  -> send game:afk(seat, null) to both seats

-> afk_answer deadline passes                   (Room alarm)
  -> if the match is not playing, drop the row
  -> if the seat to move has no open socket, end the check as if answered and send game:afk(seat, null): the reconnect deadline covers it
  -> otherwise the other seat wins, reason abandoned
```

`game:present` carries no `seq`, so a tap that crosses a move is never rejected as stale. A move or a DAM claim restarts the ask in its own transaction, and the client clears the check when it applies `game:turn_played` or `game:dam_claimed`. The client shows the player to move a dialog with one button, plays the turn sound and changes the tab title. The other player sees a line that says the Room is waiting.

### Disconnect and reconnect

```mermaid
sequenceDiagram
  participant A as Player A
  participant R as Room
  participant B as Player B
  A--xR: socket closes
  R->>R: reconnect deadline for A = now + 60 s, seq + 1
  R-->>B: game:presence(A away, deadline)
  A->>R: new room socket
  R->>R: clear the reconnect deadline, seq + 1
  R-->>A: room:snapshot
  R-->>B: game:presence(A back)
```

The bank keeps running while a player is away. The match ends at whichever deadline comes first: the turn deadline or the reconnect deadline. The reconnect length is `RECONNECT_SECONDS`, 60 by default. With a 5-minute bank the reconnect deadline usually comes first, unless the player away has less than 60 seconds left. The still-there check is skipped while the player to move has no open socket.

```
-> socket closes                                (Room)
  -> find the seat for this socket              R: Sockets       E: NoSeat -> do nothing (closed with 4003)
  -> if the match is not playing, do nothing    (a waiting match has the start deadline)
  -> if the seat has another open socket, do nothing   (a replaced socket closes with 4001)
  -> if the seat already has a reconnect deadline, do nothing   (a repeated close never moves it)
  -> in one storage transaction                 R: RoomStorage   E: StorageFailed -> die
    -> save the reconnect deadline for the seat, now + RECONNECT_SECONDS
    -> seq + 1
  -> set the alarm to the earliest deadline     R: Alarm
  -> send game:presence(seat away, deadline) to the other seat   R: Sockets

-> the second seat connects and the match goes playing
  -> start the reconnect deadline, as above, for a seat with no open socket   (it left while the match waited)
  -> send room:snapshot to every open socket of the first seat   R: Sockets

-> a seat connects with a reconnect deadline saved
  -> in one storage transaction: delete it, seq + 1
  -> set the alarm to the earliest deadline
  -> send game:presence(seat back, null) to the other seat, then room:snapshot to the new socket
```

`game:presence` bumps `seq` like a game action, so the client checks it the same way as a turn: a gap sends `room:sync`. The new socket gets no presence, because its snapshot already holds the new `seq` and `connected` for both seats. The snapshot has no reconnect deadline, so a client that connects while the other player is away shows "away" without a countdown.

The first seat to connect holds a snapshot with the status `waiting`, and the client lets a player move only in `playing`. Nothing else tells that seat the match began, because the second seat's connect is not a turn and bumps no `seq`. So the second seat's connect sends the first seat a fresh snapshot too. Without it a player who connected first cannot move until their tab sends `room:sync`, and when that player is first to move, neither player can move.

On every connect, the Room sends the connecting socket one `room:snapshot` with the full match. It does not replay the messages the client missed. A snapshot is under 2 KB, and it is always correct, however many messages the client missed. Replay needs the client and the Room to agree on what was missed, which is one more thing that can go wrong. The `moves` table is still kept, for history and future replays.

The client applies a `game:turn_played` only when its `seq` is exactly one more than the last `seq` it holds. Otherwise the client sends `room:sync` and waits for a snapshot.

### Timers fire from one alarm

Each Durable Object has one alarm. The Room keeps a list of deadlines in storage and always sets the alarm to the earliest one.

```
-> alarm()                                      (Room)
  -> read the deadline list                     R: RoomStorage, Clock
  -> for each deadline at or before now
    -> start deadline      -> if the match is waiting, end it as aborted and close the room
    -> turn deadline       -> if the match is playing and `turn_deadline` has passed, the other seat wins by timeout
    -> afk_ask             -> if the match is playing, ask the seat to move (see "Still-there check")
    -> afk_answer          -> if the match is playing, the other seat wins, reason abandoned
    -> reconnect deadline  -> if the match is playing and the seat has no open socket, the other seat wins by disconnect
    -> any of these whose saved state no longer holds -> drop the row, do nothing
    -> rematch deadline    -> if the match is ended, close the room; with both seats ready, run the move to the new room again (see "End the match and offer a rematch")
    -> history outbox      -> if the outbox row is there, write the summary to D1   R: History   E: D1Failed -> retry at the next alarm, backoff up to 1 h
    -> release deadline    -> if the match is closed, call User.release for both seats   R: UserNs   E: RpcFailed -> retry at the next alarm, 10 s later
    -> cleanup deadline    -> if the summary is in D1 and both users are released, delete all storage; otherwise move the deadline 1 h later
  -> set the alarm to the next deadline, if there is one
```

The `release` row is the mark "the users are not released yet": `close` writes it, and it stays, set to the next try, until both `User.release` calls have answered. The rematch, outbox and release rows are dropped the same way as the others when the saved state no longer backs them: a rematch row in a room that is not `ended`, an outbox row with no outbox row in storage, a release row in a room that is not `closed`. `deleteAll()` empties the storage, and on newer compatibility dates it removes the alarm too. The Room then creates the empty tables again with `migrate` and sets no alarm, so the same instance sees an empty room: a late alarm does nothing and a socket connect closes with 4003. The tables are created again by the constructor in any case when the object wakes.

Before it acts, the alarm checks each deadline against the saved state, in time order, and reads the match again before each one. A turn deadline that a move already replaced, a reconnect deadline that the seat answered, a start deadline after play began, and any deadline after the match ended do nothing. A late or repeated alarm is therefore harmless, and two deadlines that pass together end the match once.

The Room also enforces the turn deadline when an action arrives late. A `game:turn` or `game:claim_dam` that arrives at or after `turn_deadline`, before a late alarm has fired, is not applied: the match ends by timeout and the seat to move loses, the same result the alarm gives.

Each write that changes a deadline is followed by `Alarm.set` with the earliest `at` of the rows left, or no alarm when there are none: `init` (start), the second seat's first connect (start out, turn in), a turn (turn), a socket close and a reconnect (reconnect), and `endMatch` (start, turn and reconnect out, outbox and rematch in), a failed `moveRoom` (rematch moved 10 s on), a finished rematch (rematch out, cleanup in), a failed D1 write (outbox moved to the next try), and `close` (rematch out, cleanup and release in, then release out when both calls have answered).

With the default lengths a disconnect usually ends the match before the bank does, because 60 s is shorter than a 5-minute bank. Set `BANK_SECONDS` below `RECONNECT_SECONDS` to see a loss by timeout while a player is away.

The client draws both players' clocks: the player to move counts down to `turnDeadline`, and the other stands at its entry in `banks`. It counts from `serverNow` and the time since it first saw that value. The client clock is only for display. The Room's alarm decides.

The full list of deadlines is in [Timers](system-reference.md#timers).

The User object has one alarm too. It keeps its invite deadlines in the `deadlines` list and always sets the alarm to the earliest of them, the stale-claim deadline (`claimedAt` and 30 seconds) and the accept retry (`retryAt`, while the user is `accepting`). Before it acts, it checks each invite deadline against the saved invite, as the Room does, and a late or repeated alarm does nothing. [Invite a friend](#invite-a-friend) has the `alarm()` steps.

### End the match and offer a rematch

```mermaid
sequenceDiagram
  participant A as Player A
  participant R as Room
  participant B as Player B
  participant D as D1
  participant U as User objects
  R->>R: status ended, save summary to the outbox
  R-->>A: room:ended
  R-->>B: room:ended
  R-->>A: room:rematch_state(ready empty, deadline)
  R-->>B: room:rematch_state(ready empty, deadline)
  R->>D: write the summary
  A->>R: room:rematch
  B->>R: room:rematch
  R->>R: create the new room with init
  R->>U: moveRoom(old, new)
  R-->>A: room:moved(newRoomId)
  R-->>B: room:moved(newRoomId)
```

Failure handling:

```
-> endMatch(result)                             (Room)
  -> in one storage transaction                 R: RoomStorage   E: StorageFailed -> die
    -> status ended, seq + 1, no turn deadline or draw offer, summary, outbox row, rematch deadline = now + 15 s
  -> send room:ended to both seats
  -> send room:rematch_state to both seats, with the same seq, ready empty and deadline = the rematch deadline
  -> write the summary to D1                    R: History       E: D1Failed -> escape, the outbox retries from the alarm

-> room:rematch                                 (Room)
  -> require status ended, before the deadline  E: RematchClosed -> escape, the sender gets error { tag: "RematchClosed" }
  -> mark the seat ready (a repeat changes nothing), send room:rematch_state to both seats
  -> if both seats are ready
    -> newId = rematchRoomId(roomId)            R: Digest
    -> Room(newId).init(same setup and seats, the other seat first)   R: RoomNs   E: RpcFailed -> retry x2, then close this room
    -> User.moveRoom(oldId, newId) for each     R: UserNs        E: RpcFailed -> retry x2, then the rematch deadline moves 10 s on and the alarm runs this step again
    -> both moved: close this room with no release, send room:moved(newId)

-> room:leave, or the rematch deadline passes
  -> close the room, send room:rematch_state with deadline = now
  -> User.release(roomId) for each              R: UserNs        E: RpcFailed -> retry from the alarm
  -> set the cleanup deadline to now + 3 days
```

`room:rematch_state` carries `ready`, the seats that pressed Rematch, and `deadline`, when the window closes. It does not move `seq`, because the ready seats are not match state and no game action follows the end: the message carries the `seq` the match ended with, so a client that missed `room:ended` finds the gap, and a message with an older `seq` is ignored. `endMatch` sends it right after `room:ended`, with `ready` empty and the rematch deadline, so a player on the result screen has Rematch on at once and needs no reconnect to learn the deadline; the order matters, because a message with a `seq` ahead of the client's makes it resync. The snapshot has no rematch state, so a socket that gets a snapshot of an `ended` room is sent a `room:rematch_state` right after it. The same message ends the window early: a Back to lobby (or the rematch deadline) closes the room and sends it to both seats with `deadline` set to now, and a client reads a deadline that is not in the future as "the window is over" and turns Rematch off. No close code and no new message are needed. A seat that is not connected misses these messages and learns the room is `closed` from its snapshot.

The new room's id is not drawn: it is the first 16 bytes of SHA-256 of `rematch:` and the old id, in the same base32 as any room id. Every run of the move (the second press, the alarm, a run that stopped half way) therefore names the same room, `Room.init` of it does nothing the second time, and the Room keeps no extra state for it. Both seats ready is the saved mark that the move is under way: the alarm's rematch case runs the move again instead of closing the room. A new room that cannot be set up after the retries closes this one and releases both users. A `User.moveRoom` that fails leaves the room `ended`, moves the rematch deadline 10 s on, and `room:moved` waits until both users have moved, so a user is never left `in_match` in a room that has closed. Only the run that closes the room sends `room:moved`. A `room:leave` once both seats are ready does nothing, because the other player has moved or is moving, so the result screen turns Back to lobby off while the move is starting. Closing the room empties `rematch_ready` and sends `room:rematch_state` with `ready` empty and `deadline` now, so a new room that failed to start never reads as "both ready". That makes "closed, with both seats in `rematch_ready`" mean "closed by a move" (a close that is not a move cannot leave both there): a socket that opens in such a room gets `room:moved` with the id `rematchRoomId` gives, right after its snapshot, so a player whose socket dropped as `room:moved` went out still follows the match. A player who is not connected when the move finishes is in the new room already, and its start deadline ends the match as aborted after 20 s if they never come.

`summary.startedAt` is `meta.created_at`, up to 20 seconds before play started, because the Room stores no start time.

The D1 write is one `Db.batch`: an `INSERT OR IGNORE` into `matches`, two into `match_players` and, for a win, one that unlocks the winner's titles. When a save unlocks any, the Room sends the winner `room:titles`; a winner who has left finds them in `GET /api/titles`. The write runs at once from `endMatch`, after `room:ended` is sent, and a failure does not touch the match. The summary stays in the `outbox` row, `attempts` counts the failed writes, and the `outbox` deadline moves to now plus 10 s × 2^(failures before this one), up to 1 hour. Its first value, set by `endMatch`, is 10 s after the end, so the alarm does not run a second write while the first is still waiting for D1. A write that is repeated adds nothing. The rematch window closes 15 seconds after the end, whether or not D1 has the summary yet. A closed room deletes its storage 3 days later, but only when D1 has the summary and both users are released. If not, the deadline moves 1 hour later, and the Room tries again.

Closing is one storage transaction (status `closed`, rematch row out, cleanup row in, release row in 10 s ahead), and then the `User.release` calls. Both calls are always made, and a call that fails or dies is logged and counted as not released. When one fails, the `release` row moves 10 seconds on, and the alarm calls both again, which is safe because `release` does nothing for a user who has already left the room.

The players stay `in_match` until the rematch window closes or the move to the new room is done. During those 15 seconds, nobody can invite them and they cannot queue, so a rematch never clashes with another match. A player who presses Back to lobby ends the window for both players.

Leaving a match or the tutorial must not leave it behind the lobby in the browser history, or Back would reopen a game that is over: a new game against the computer, a restarted tutorial, or `/match?room=` for a room that is closed. Each history entry the app makes carries `{ app, from }` in `history.state`, where `from` is the screen of the entry before it. A push saves the screen it left, and a replace keeps the `from` of the entry it replaces. Every way out (Leave, the menu's Leave match, Back to lobby on the result, and the tutorial's Leave, Skip and Back to lobby) calls `history.back()` when `from` is the lobby, so the match entry is gone and Back shows the screen before the lobby. In any other case (a match opened from a link or a typed address, or reached from Setup or History) the entry is replaced with the lobby, so Back shows whatever was before. The tutorial's Quick match and Play vs computer replace the tutorial entry, so Back from them does not reach the lessons. A rematch moves the room by replacing the entry and keeps `from`. A match found while the player is in another game or the tutorial replaces that entry too. Out of scope: the browser's own Back, pressed during a game against the computer, drops that game, and Forward starts a new one.

`release` and `moveRoom` check that the user's current room is the one they name. A late call for an old room does nothing.

### Load match history

```
-> GET /api/history?outcome=&cursor=           (Worker)
  -> check the session                          R: Db   E: NotSignedIn -> escape 401
  -> decode the outcome and the cursor                  E: ParseError -> escape 400 (empty body)
  -> count wins, losses and draws               R: Db   E: D1Failed -> retry x1, then escape 503
                                                (all of this user's matches, aborted left out)
  -> read up to 21 matches for this user        R: Db   E: D1Failed -> as above
                                                (only the outcome asked for, if any; 20 are returned, the 21st only says that more follow)
  -> read the opponents' names for the page     R: Db   E: D1Failed -> as above
                                                (one query, skipped when the page is empty)
  -> return the matches, the next cursor and the totals
```

The `nextCursor` is set only when a match follows the page, so the last page has `nextCursor: null` and the client never loads an empty page. The history screen shows its empty state when the first page is empty. Choosing a filter pill loads the first page again with that `outcome`, and an answer for an earlier filter is dropped. The totals do not depend on the filter, so the card keeps its numbers while the list reloads.

The client keeps the last first page of each filter in memory (`apps/web/src/history/cache.ts`), shared by History and the lobby's recent matches. A screen that has a cached page shows it at once. A page that arrived less than 30 seconds ago (`STALE_MS`) counts as up to date, so nothing is asked for. An older one is loaded again in the background. A match that ends marks every cached page as old, so History shows the new match on its next visit. The answer replaces the list in place, and rows keyed by room keep their DOM. Only the first visit with nothing cached shows "Loading". If the background load fails, the old list stays with a note and a Retry button. "Load more" waits until the list is up to date, because the new first page replaces the list and its cursor. Every visit to the landing page clears the cache, because every way a session ends goes there. A page reload also clears it.

The signed-in profile (`apps/web/src/auth/cache.ts`) and the friends list (`apps/web/src/friends/cache.ts`) are kept the same way, so coming back to the lobby shows them at once. Neither has a freshness window: every screen that reads one loads it again when it mounts, and the answer replaces what shows. A failed load keeps the old data. They are cleared with the history cache.

The Titles list (`apps/web/src/titles/cache.ts`) is kept and cleared the same way. A failed refresh shows a note over the old list, and an answer to a request sent before a title change is never shown or kept.

## Error policy

The flows above each say how a step fails. This table collects the decisions in one place.

| Error                                                           | Where        | What happens                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IllegalTurn`, `IllegalDam`, `StaleSeq`                         | Room         | Escape. Only the sender gets `game:rejected`, and nothing changes. The client plays the invalid-move sound and keeps the path.                                                                                                                                               |
| `StatusConflict`, `InviteClosed`                                | User object  | Escape. The sender gets `error` or `invite:closed`.                                                                                                                                                                                                                          |
| `NotFriends` on `invite:send`                                   | User object  | Escape. The sender gets an `error` message with `tag: "NotFriends"`, stays `idle`, and nothing is stored or delivered. A send to yourself is the same: nobody is their own friend.                                                                                           |
| `InMatch`                                                       | User object  | Escape. `DELETE /api/me` answers 409, and Settings says to finish or leave the match first.                                                                                                                                                                                  |
| `UsernameTaken`                                                 | Worker       | Escape. `PATCH /api/me/username` answers 409, and the Settings field says the name is taken. Nothing changes.                                                                                                                                                                |
| `RateLimited` on the user search                                | Worker       | Escape. `GET /api/users/search` and `POST /api/friends/requests` together, over 20 in 60 seconds for the user, answer 429, and nothing runs or is written.                                                                                                                   |
| `NotFound`, `AlreadyFriends`, `FriendLimit`, `NotFriends`       | Worker       | Escape. The friends route answers 404, 409, 409 and 403, and nothing changes. The Friends screen shows the limit, and reads the others from the lists it fetches next.                                                                                                       |
| `RpcFailed` telling the other user (`friendsChanged`)           | Worker       | Retry twice with 100 ms between tries, then log it. The write is done, so the route still answers 204. The other player's tab shows the change at its next fetch: a reopen, or the next `friends:changed`, or a reconnect of its socket.                                     |
| A username clash in generation                                  | Worker       | Retry with `name2` to `name5`, then a random 4 to 6 digit suffix. The 20th clash in a row dies, so the sign-in fails and is not retried.                                                                                                                                     |
| `ParseError` on a client message                                | Any socket   | Escape. The message is rejected, and the sender gets an `error` message with `tag: "ParseError"`. After 10 bad messages in one minute, the socket closes with code 1008.                                                                                                     |
| `OAuthFailed`                                                   | Worker       | Escape to the landing page with a plain message                                                                                                                                                                                                                              |
| `RateLimited`                                                   | Worker, User | Escape. `start` answers 429, and `callback` redirects to the landing page with `rate_limited`. A socket upgrade is accepted and closed with 4029. An `invite:send` over 5 in 60 seconds for the user gets an `error` message with `tag: "RateLimited"`, and nothing changes. |
| `RateLimitError`                                                | Worker       | The Worker logs it and the request goes on, so a broken limiter never blocks sign-in, a socket or an invite.                                                                                                                                                                 |
| `ProviderUnavailable`                                           | Worker       | Retry twice with 200 ms between tries, then escape with "Try again"                                                                                                                                                                                                          |
| `RpcFailed` copying the profile                                 | Worker       | Retry twice with 100 ms between tries, then log it. The sign-in finishes, and the User object loads the profile from D1 when it has none.                                                                                                                                    |
| `presence()` failing, dying or timing out in `GET /api/friends` | Worker       | Exception to the `RpcFailed` row: one try, no retry, and 2 seconds at most for each friend. A failure, a defect or a timeout is logged, and that friend shows as offline and not invitable. The list never fails because of presence.                                        |
| `Busy` and `RpcFailed` delivering an invite (`invite:send`)     | User object  | `Busy` closes the invite as `busy`. `RpcFailed` retries twice, then expires the invite, tells the friend, and A is `idle`. A's tabs hear `invite:closed` either way.                                                                                                         |
| `D1Failed` in the send step (friend check, friend's card)       | User object  | Retry once, then die. The runtime closes the sender's socket with 1011, and the client reconnects. Nothing was written yet.                                                                                                                                                  |
| `RpcFailed`                                                     | Any object   | Retry twice with 100 ms between tries, then the escape that the flow names.                                                                                                                                                                                                  |
| `RpcFailed` asking the inviter to accept                        | User object  | Retry twice, then stay `accepting` and ask again from the alarm every 10 seconds until the inviter answers. The tab gets an `error` message.                                                                                                                                 |
| `D1Failed` during a request                                     | Worker       | Retry once, then escape 503. The sign-in callback retries twice.                                                                                                                                                                                                             |
| `D1Failed` extending a session                                  | Worker       | Escape. The failure is logged and the session stays valid on its old expiry. The next request tries again.                                                                                                                                                                   |
| `D1Failed` in the daily session cleanup                         | Worker cron  | Escape. The failure is logged, and the next day's run deletes the rows.                                                                                                                                                                                                      |
| `D1Failed` in the history write                                 | Room         | Escape to the outbox. The alarm retries with a backoff of up to 1 hour.                                                                                                                                                                                                      |
| `D1Failed` loading a profile                                    | Room         | Retry once, then close that socket with code 1011. The client reconnects and gets a snapshot.                                                                                                                                                                                |
| `D1Failed` loading the card for `claim`                         | User object  | Retry once, then die. The Matchmaker sees `RpcFailed`, retries twice, and drops the user, who stays `queued` and can leave.                                                                                                                                                  |
| `StorageFailed`                                                 | Any object   | Die. The object may keep running. On a socket message, the Room closes the sender's socket with code 1011, as it does for any bug there. The client reconnects and gets a snapshot.                                                                                          |
| The engine throws                                               | Room         | Die. The engine returns rule errors as values, so a throw is a bug.                                                                                                                                                                                                          |
| `ParseError` on our own stored data                             | Any          | Die                                                                                                                                                                                                                                                                          |

Every call that is retried must be safe to receive twice. `join`, `leave`, `claim`, `unclaim`, `notifyMatch`, `init`, `release`, `moveRoom`, `deliverInvite`, `declineInvite`, `closeInvite`, `acceptInvite`, `friendsChanged`, `checkClosable` and `closeAccount` all check the ids they get, and they give the same answer to a repeat.

## Tests swap the services, not the graph

Each step's `R:` column names a service, such as `RoomStorage` or `Clock`. In production, a service talks to Cloudflare. In tests, the same service is an in-memory fake. The call graph stays the same, and only what sits behind `R:` changes.

Production, play a turn:

```
-> game:turn                     R: Sockets
  -> Engine.applyTurn
  -> save state and the move     R: RoomStorage   E: StorageFailed -> die
  -> set the alarm               R: Alarm, Clock
  -> send to both seats          R: Sockets
```

Tests, play a turn:

```
-> game:turn                     R: Sockets.recording
  -> Engine.applyTurn
  -> save state and the move     R: RoomStorage.memory
  -> set the alarm               R: Alarm.recording, TestClock
  -> send to both seats          R: Sockets.recording
```

With these fakes, `bun test` can play a whole match without Cloudflare. To check a timeout, move `TestClock` forward past the bank and fire the alarm. The Playwright tests then run full matches through `alchemy dev`, to check the real bindings.

The engine needs no services at all. Its correctness comes from Bend 2 proofs, described in [Prove the rules, then play real matches](tech-stack.md#prove-the-rules-then-play-real-matches).

In code, the `Effect.gen` body is the happy path from the graph. The `.pipe()` after it handles every error the body can raise:

```ts
const playTurn = (socket: WebSocket, msg: GameTurn) =>
	Effect.gen(function* () {
		const seat = yield* Sockets.seatOf(socket)
		const room = yield* RoomStorage.load
		yield* requirePlaying(room)
		yield* requireSeq(room, msg.seq)
		const result = yield* Engine.applyTurnE(room.game, { seat, path: msg.path })
		const next = yield* RoomStorage.commitTurn(room, seat, result)
		yield* Deadlines.reschedule(next)
		yield* Sockets.broadcast(turnPlayed(next, seat, result))
		yield* endIfOver(next)
	}).pipe(
		Effect.catchTags({
			NotPlaying: (e) => Sockets.reply(socket, rejected(e)),
			StaleSeq: (e) => Sockets.reply(socket, rejected(e)),
			IllegalTurn: (e) => Sockets.reply(socket, rejected(e)),
		}),
		// StorageFailed is left to die. A socket with no seat is closing, so it gets no reply.
	)
```

`Engine.applyTurnE` turns the engine's `Result` into an Effect with `IllegalTurn` in the error channel. The engine package itself does not use Effect.

Each object builds its Effect runtime once, in its constructor. An object that wakes from hibernation runs its constructor again, so the object never keeps important state only in memory.

## The client

```mermaid
flowchart TB
  Net["net/<br/>sockets, decode, seq check"] --> Store["match/<br/>match store"]
  Engine["packages/engine"] --> Store
  Store --> Screens["app/<br/>screens and buttons"]
  Store --> Render["render/<br/>Canvas 2D, then WebGL2 and WebGPU"]
  Store --> Audio["audio/<br/>Web Audio, ZzFX, Kenney sounds"]
  Screens -- "player input" --> Store
  Store -- "game:turn, game:claim_dam" --> Net
```

The match screen reads one store with two parts:

- `server` is the last `MatchView` from the Room. Only server messages change it.
- `local` holds the selected stone, the path the player is building, and the animation queue.

The hints come from `Engine.legalTurns(server.game)`, filtered to the paths that start with `local.path`. The Play button is active when `local.path` is a full legal turn. The DAM button lights up on this player's turn when `server.game.pendingDam.against` is the other seat.

Whenever the landing page shows, the client asks `GET /api/me`, and a signed-in player goes to `/lobby`. This holds for in-app navigation too, not only the first load. The one exception is a first load with `signin_error`, which stays to show the message. A cold load of `/` does not wait for that answer when the browser holds the sign-in hint (`apps/web/src/auth/hint.ts`, the `damdaman.signedIn` key in `localStorage`): the router rewrites the address to `/lobby` before the first paint. Every `GET /api/me` that answers with a user sets the hint, and only the landing page clears it, because every way a session ends goes there. A stale hint shows the lobby until its first `NotSignedIn` answer sends the player to the landing page. **Leave match** in the match screen's menu goes to the lobby and does not send `room:leave`. The seat goes away and the reconnect window runs, and the lobby offers the way back.

**Try as guest** on the landing page sets the guest flag (`apps/web/src/auth/guest.ts`, the `damdaman.guest` key in `localStorage`). Guest mode lives only in the browser: the Worker and D1 know nothing of a guest. The two redirects read the flag differently. On a cold load of `/` a guest counts like a browser with the sign-in hint, so a reload skips the landing page. The redirect on the landing page itself looks only at the session, or a guest who taps a sign-in card would bounce back to the lobby before the sign-in buttons show. The flag stays until a sign-in succeeds: the first `GET /api/me` that answers with a user clears it, as it sets the hint. OAuth returns to `/lobby` and not to `/`, so the guest lobby shows for that one round trip. [The system reference](system-reference.md#guest-mode) has what a guest can do.

The room socket (`net/room-socket.ts`) checks `seq` before anything reaches the store: a message applies only when its `seq` is the last plus one. Any other `seq`, or a frame that fails to decode, sends `room:sync`, and the socket ignores messages until the snapshot comes. The turn itself is applied on the client with the same engine function the Room ran.

When `game:turn_played` arrives, the store updates `server` at once and adds the move to the animation queue. The board plays the queue at the agreed timing: step 200 ms, hop 260 ms, lift 140 ms, land 100 ms. Input stays blocked until the queue is empty, so the picture never falls behind the state.

The renderer sits behind one interface. Canvas 2D implements it in Phase 1, and WebGL2 and WebGPU implement the same interface later. The interface and the list of client resources that need cleanup are in [the system reference](system-reference.md#client). The client's folders are in [the project structure](tech-stack.md#project-structure).

## Build order

| Phase  | What this doc's parts become                                                                    |
| ------ | ----------------------------------------------------------------------------------------------- |
| 1      | The engine and its Bend 2 proofs, the match store with a local opponent, the Canvas 2D renderer |
| 2      | The protocol, the Room, the room socket, snapshot sync, play a turn, claim DAM, reconnect       |
| 3      | Sign-in, sessions, socket checks                                                                |
| 4      | The User object, the Matchmaker, the queue, invites, the in-between state rule                  |
| 5      | Timers, ending a match, history, rematch                                                        |
| 6 to 8 | The renderer backends, audio, launch work                                                       |

## Open questions

These choices are hard to change later. A question that starts with "Decided:" is settled. The others are open.

1. Decided: friend list with request and accept. A player finds another by exact username, sends a request, and the other accepts or declines. The three options compared like this:
   - Search by name. Privacy: it shows display names to strangers, and names are not unique, so a search can pick the wrong person. Effort: a search endpoint, an index and a rule for duplicate names. Friends not online: an invite lasts 30 seconds, so an offline friend misses it.
   - Friend list. Privacy: the best of the three, because only friends see each other. Effort: the most, with friend requests, accepts, removal and a table. Friends not online: the friend sees the invite only if it waits in their inbox.
   - Invite link. Privacy: no names are exposed, and only people who get the link can open it. Effort: the least, with no friend list, no search and no table. Friends not online: the link waits for 10 minutes and works when the friend arrives, even after a sign-in. This option was built first and removed when the friends list landed.

   The list wins on privacy, and the username makes a search exact, so it cannot pick the wrong person. Its cost is the table, the requests and the caps (200 friends, 50 requests waiting). Blocking is not built. A request that the other player sent first is accepted by sending one back. [Friend requests](#friend-requests) has the flow. Presence and [Invite a friend](#invite-a-friend) build on the list.

2. Decided: the player who moved second in the last match moves first in the rematch.
3. Decided: one Matchmaker per mode and preset, six in total, because the queue only pairs players with the same preset.
4. Decided: reconnect sends a snapshot only, with no replay of missed messages.
5. Decided: players stay locked for the 15-second rematch window, so they cannot get invites or queue until it closes, unless one of them presses Back to lobby.
6. Decided: a room that does not see both players connect within 20 seconds of `init` ends as aborted, and nobody wins or loses.
7. Decided: Solid 2 builds the screens, and the board and the renderers stay framework-free. React built them until issue #97 replaced it for a smaller bundle and DOM updates without a virtual DOM. [The UI framework choice](tech-stack.md#use-solid-2-for-the-screens-and-keep-the-board-framework-free) compares React, no framework, Vue and Solid.
8. Decided: the backend uses Effect everywhere except the rules engine, which stays plain TypeScript. [The engine choice](tech-stack.md#use-effect-for-the-backend-and-keep-the-engine-plain) explains why.
9. Decided: `packages/engine` stays plain TypeScript, and `verification/` holds a Bend 2 model of the rules with the proofs. [The decision](../decisions/engine-and-proofs.md) has the measurements and reasons.
10. Decided: a player deletes their own account from Settings, at once. Their `users` row cascades, and opponents keep the match as "Deleted player". [The decision](../decisions/account-deletion.md) has the options and reasons.
11. Decided: each player has a 5-minute bank with 5 seconds added for each move (5+5), the same for every match, with no choice in Setup. A DAM claim earns no increment. A player who has not acted for 60 seconds of their turn is asked whether they are still there, and loses as `abandoned` without an answer in 15 seconds. The bank keeps running while a player is away, and the reconnect deadline or the bank ends the match, whichever comes first. Local play and games against the computer show no clock. [The decision](../decisions/turn-clock.md) has the options and reasons.
