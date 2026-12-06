# Dam-daman on Cloudflare: Build Research

Copied from the [Claude Doc](https://claude.ai/artifact/LcHPLxERm1Jzr3DjMHvuBh) on 5 December 2026.

## Summary

Build Dam-daman as one Cloudflare Worker. The Worker serves the Vite client as static files, checks the session, and passes each WebSocket to a Durable Object. Each match gets its own Room Durable Object, which keeps the board in its own SQLite storage, so no separate database or cache is needed. D1 stores users, sessions and match history. Effect 4.0 became stable on 30 September 2026, with bug fixes promised until September 2029, so the backend can use a stable Effect release.

Three decisions shape the build the most:

- The board must be defined first. The wikibooks page explains the rules but does not show the board. Two open-source versions use the same 37-point board: a 5×5 square with diagonals plus two triangles, with 76 lines between points. The rules engine is built on that board.
- Durable Objects hold the match state and run the timers. One object per match owns the match state and handles moves one at a time. Its alarm runs the turn clocks, invite expiry and the wait after a disconnect.
- You write the renderer yourself, WebGL2 first and then WebGPU. The scene is one board and 32 stones, so it needs no 3D library. Building both backends behind one interface is part of the learning goal.

## Game rules

The [wikibooks ](https://id.wikibooks.org/wiki/Katalog_Permainan_Tradisional_Jawa_Barat/Dam-Daman)[pag](https://id.wikibooks.org/wiki/Katalog_Permainan_Tradisional_Jawa_Barat/Dam-Daman)[e](https://id.wikibooks.org/wiki/Katalog_Permainan_Tradisional_Jawa_Barat/Dam-Daman) gives the core rules. It does not show the board, and some rules change from region to region. So the engine treats those rules as options chosen for each match. The table shows each rule, where it comes from, and how the engine handles it.

| Rule                  | What the sources say                                                                                                                                                                          | How the engine handles it                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Players and pieces    | 2 players, 16 pebbles each (wikibooks). Other names: Damdas, Bas-basan, catur Jawa.                                                                                                           | `mode: 16` is the standard game. `mode: 10` uses the 25-point board without triangles (see Board geometry).                                                                                                                                                                                                                                                                                                                                     |
| Who starts            | Players decide by suit or hompimpa.                                                                                                                                                           | The server picks at random and records the result.                                                                                                                                                                                                                                                                                                                                                                                              |
| Move                  | A piece moves one step along a line, "forward or in another direction" (wikibooks). [punyasurya/dam-daman](https://github.com/punyasurya/dam-daman) does not let normal pieces move backward. | Option `backwardMove: boolean`, default `false`.                                                                                                                                                                                                                                                                                                                                                                                                |
| Capture               | A piece jumps over an opponent's piece next to it and lands on the empty point behind it, on the same line. The jumped piece leaves the board.                                                | Three points in a row on one line: the moving piece, the captured piece and the landing point.                                                                                                                                                                                                                                                                                                                                                  |
| Multi-jump (ngeracik) | The same piece keeps jumping in one turn while it can still capture.                                                                                                                          | A move is a list of point ids, and the server checks each jump. Option `mustContinueJump: boolean`, default `true`: after a capture, the piece keeps jumping while it can. When `false`, stopping while a jump is still possible counts as a missed capture.                                                                                                                                                                                    |
| DAM penalty           | If a player skips a capture they could make, the opponent removes 3 of that player's pieces, chosen freely, and then still makes a move (wikibooks).                                          | Option `damPenalty: 0 to 3`, default 3. Only the next player can claim it, and only before their own move. The server stores `pendingDam` and clears it as soon as that player moves. Skipping the first jump of a possible multi-jump counts as a missed capture.                                                                                                                                                                              |
| Forced capture        | Not in wikibooks. punyasurya offers it as the "Wajib Makan" mode.                                                                                                                             | Option `mustCapture: boolean`. When `true`, the DAM rule is off.                                                                                                                                                                                                                                                                                                                                                                                |
| King (raja)           | A piece that reaches the "puncak" becomes a king. A king can move several steps if the number of steps is odd (wikibooks). Other versions offer a flying king or no king.                     | Option `king: "oddSteps" \| "flying" \| "none"`, default `oddSteps`. A king slides 1, 3 or 5 points along one straight line over empty points, never 2 or 4. A king still captures only a piece next to it, landing on the point right behind. Option `promotionTarget: "apex" \| "farRow"`. `apex` is the default for mode 16: the far middle point of the opponent's triangle (`2,0` or `2,8`). Mode 10 has no triangle, so it uses `farRow`. |
| Win                   | Wikibooks gives two rules: the player who captures the most pieces wins, and a player with no piece left to move loses.                                                                       | A player wins when the opponent has no pieces or no legal move.                                                                                                                                                                                                                                                                                                                                                                                 |
| Draw                  | Not in wikibooks. punyasurya: 100 moves without a capture, or the same position 3 times.                                                                                                      | Option `drawAfterQuietMoves`, plus a draw when the same position appears 3 times.                                                                                                                                                                                                                                                                                                                                                               |

The game follows the wikibooks rules. Where that page says nothing, for example about the board shape, forced captures or draws, the defaults come from the open-source versions. Rules from other regions stay available as options. Players pick the options when they set up a match, and both players see them before the first move.

Check one point on a real board. "Puncak" means peak, but on this board each triangle's narrow tip touches the square, and its far end is a row of three points. The default treats the far middle point as the puncak. Switch to `farRow` if local players count the whole far row.

## Board geometry

The Javanese board has 37 points and 76 lines between them. It is a 5×5 square with alquerque-style diagonals, plus a triangle (gunungan) on each short side. [masisparmo/game-damdaman](https://github.com/masisparmo/game-damdaman) lists 37 points, 76 connections and seven points with 8 neighbors each. The layout below matches those counts. It is a reconstruction, so check it against a photo of a real board before you build on it.

Put every point on a grid with `x` from 0 to 4 and `y` from 0 to 8:

- Top triangle: `x = 0, 2, 4` at `y = 0`, and `x = 1, 2, 3` at `y = 1`.
- Square: `y = 2` to `6`, every `x` from 0 to 4 (25 points).
- Bottom triangle: `x = 1, 2, 3` at `y = 7`, and `x = 0, 2, 4` at `y = 8`.

Model the board as lines, not as separate connections. Two points are neighbors when they sit next to each other on a line. A capture uses three points in a row on one line. This one rule covers moves, jumps and multi-jumps in both the square and the triangles, because the triangles' sides continue the square's diagonals.

```ts
type P = `${number},${number}`

export const LINES: ReadonlyArray<ReadonlyArray<P>> = [
	// square rows
	...[2, 3, 4, 5, 6].map((y) => [0, 1, 2, 3, 4].map((x) => `${x},${y}` as P)),
	// columns: the middle one runs through both triangles
	...[0, 1, 3, 4].map((x) => [2, 3, 4, 5, 6].map((y) => `${x},${y}` as P)),
	[0, 1, 2, 3, 4, 5, 6, 7, 8].map((y) => `2,${y}` as P),
	// triangle cross bars
	["1,1", "2,1", "3,1"],
	["0,0", "2,0", "4,0"],
	["1,7", "2,7", "3,7"],
	["0,8", "2,8", "4,8"],
	// triangle sides continue into the square's diamond
	["0,0", "1,1", "2,2", "3,3", "4,4"],
	["4,0", "3,1", "2,2", "1,3", "0,4"],
	["0,8", "1,7", "2,6", "3,5", "4,4"],
	["4,8", "3,7", "2,6", "1,5", "0,4"],
	// the square's two long diagonals
	["0,2", "1,3", "2,4", "3,5", "4,6"],
	["4,2", "3,3", "2,4", "1,5", "0,6"],
]
// 20 lines, 76 neighbour pairs, 37 points
```

Starting positions:

| Mode                 | Player A                                  | Empty       | Player B                            |
| -------------------- | ----------------------------------------- | ----------- | ----------------------------------- |
| 16 pieces (standard) | Top triangle (6) and rows `y = 2, 3` (10) | Row `y = 4` | Rows `y = 5, 6` and bottom triangle |
| 10 pieces            | Rows `y = 2, 3` only                      | Row `y = 4` | Rows `y = 5, 6` only. No triangles. |

The 10-piece board is the 16-piece board without its triangles. It keeps the same 5×5 square and diagonals: 25 points, 16 lines and 56 neighbor pairs. Each player fills the two rows nearest them, and the middle row starts empty. To build its `LINES`, start from the same list and drop every point where `y` is 0, 1, 7 or 8. Keep only the part of each line inside the square. The triangle sides then shrink to 3-point lines such as `2,2 → 3,3 → 4,4`. The engine code is the same for both modes.

Add unit tests for the counts: 37 points, 76 neighbor pairs, and seven points with 8 neighbors. Then a typo in `LINES` fails the build.

![The 37-point board with the 16-piece starting position](../images/board.png)

The square's middle column runs through both triangles and ends at the middle point of each far row. The triangles' sides are the same straight lines as the square's inner diamond.

## Architecture

![System architecture: one Worker, three Durable Object classes and D1](../images/architecture.png)

The browser talks only to the Worker. The Worker checks the session and passes each socket to the right Durable Object. The objects call each other through RPC (remote procedure calls) and save lasting data to D1.

## Cloudflare services and their jobs

The whole backend is one Worker deployment, declared with [Alchemy](https://alchemy.run/) in `alchemy.run.ts`. The same Worker serves the client as [static assets](https://developers.cloudflare.com/workers/static-assets/). `alchemy dev` runs the Worker, the Durable Objects and the Vite frontend on your machine with workerd, and reloads when you change code. In CI, each pull request can deploy to its own stage, and a merge deploys to production.

| Service                   | Job in Dam-daman                                                                                             | Notes                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Worker and static assets  | Serves the single-page app. Handles `/api/*` and `/ws`, checks the session, and routes to Durable Objects.   | Use `not_found_handling: "single-page-application"` and `run_worker_first` for `/api/*` and `/ws`.                             |
| Room Durable Object       | One per match. Owns the board, checks moves, sends updates to both players, and runs the turn clock.         | SQLite storage, Hibernation WebSocket API, one alarm.                                                                          |
| User Durable Object       | One per user. Online status, the user's lobby sockets, pending invites, and the "in queue or in match" lock. | Makes "no double queue" and "accept an invite only once" simple, because one object handles one user's requests one at a time. |
| Matchmaker Durable Object | One per mode (`mm:10`, `mm:16`). Pairs waiting users and creates the room.                                   | Split by mode, and later by region, instead of one object for everyone.                                                        |
| D1                        | Users, OAuth accounts, sessions, match summaries, ratings.                                                   | Queried by the Worker, and by Room objects when a match ends.                                                                  |
| KV                        | Optional: theme and asset lists, feature flags.                                                              | Not needed for the first version.                                                                                              |
| R2                        | Optional: replays as JSON, and audio or texture packs if they grow too big for static assets.                | Not needed for the first version.                                                                                              |
| Workers Rate Limiting     | Limits `/ws` upgrades and invite spam per user.                                                              | Add before the public launch.                                                                                                  |

Durable Objects that use SQLite storage are available on the Workers Free plan, with daily limits. The [pricing page](https://developers.cloudflare.com/durable-objects/platform/pricing/) lists 100,000 requests a day on the Free plan, and each WebSocket message counts as a request. That is enough to build and test. Plan to move to the Paid plan for real traffic.

## Effect 4 on Workers

Use Alchemy for the infrastructure, and keep the game engine in plain TypeScript. Effect itself is stable. Alchemy v2 and the other Effect libraries for Cloudflare are still pre-release, so pin exact versions, including the Effect version that Alchemy expects.

| Option                                                                          | What it gives you                                                                                                                                                                                                                                                                                                                                         | Status                                       | Fit                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Alchemy](https://alchemy.run/)                                                 | Infrastructure as Effects. It declares the Worker, Durable Object namespaces, D1 and the Vite site in TypeScript, runs them locally on workerd, and can create a stage for each pull request. It also offers [Effect-native Durable Objects](https://v2.alchemy.run/providers/cloudflare/workers/durableobject) with WebSockets that support hibernation. | v2, pre-release when checked.                | Chosen. Use its Effect Durable Objects, or keep plain `cloudflare:workers` classes, which Alchemy still deploys. Its [migration guide](https://alchemy.run/migrating-from-v1) says Effect in runtime code is optional. |
| Own adapter over `cloudflare:workers`                                           | Plain `DurableObject` classes that run Effect programs through a `ManagedRuntime` built from Layers.                                                                                                                                                                                                                                                      | About 100 lines you own.                     | Fallback if Alchemy's runtime API changes.                                                                                                                                                                             |
| [effect-cf](https://cdn.jsdelivr.net/npm/effect-cf@0.16.0/README.md)            | Effect wrappers for Workers, Durable Objects, KV, D1, Queues and more.                                                                                                                                                                                                                                                                                    | v0.16. Its README targets the Effect 4 beta. | Read its source for patterns.                                                                                                                                                                                          |
| [@durable-effect/sockets](https://www.pkgstats.com/pkg:@durable-effect/sockets) | Effect WebSocket rooms on Durable Objects.                                                                                                                                                                                                                                                                                                                | v0.0.1.                                      | Too early.                                                                                                                                                                                                             |

Suggested workspace layout:

1. `packages/engine`: the rules as pure TypeScript functions over plain data (`legalMoves`, `applyMove`, `outcome`), with no Effect and no I/O. The client uses it for move hints and offline play on one screen. The server uses it to check every move.
2. `packages/protocol`: every client and server message as one Effect `Schema` tagged union, plus the shared `RulesConfig`. Both sides decode messages with the same schema. Schema can also generate random test data for property tests.
3. `apps/worker`: the Worker entry, the three Durable Object classes, and Effect services (`Auth`, `Users`, `MatchHistory`, `Clock`) provided as Layers. Each Durable Object builds its runtime once and runs every handler through it.
4. `apps/web`: the Vite client, the renderer and audio.
5. `alchemy.run.ts` at the root: the stack. It declares the Worker, the Room, User and Matchmaker namespaces, the D1 database, the Vite website and the OAuth secrets, and connects them. Only this file and `apps/worker` depend on Alchemy.

Two Workers limits shape the services:

- Bindings (`env.DB`, `env.ROOM`) exist only inside a request or a Durable Object. Build Layers from `env` for each Durable Object or request, not when the module loads.
- A Durable Object that wakes from hibernation runs its constructor again. Keep nothing important only in memory. Rebuild state from `ctx.storage` and from each socket's attachment.

## Room Durable Object

The Room object checks every move. It accepts both players' sockets with the [Hibernation WebSocket API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). While a player thinks, for example for 30 seconds, the match is idle and costs no duration charges, and the sockets stay open.

How a move runs:

1. The Worker checks the session cookie on `/ws?room=rm_...`. It then forwards the upgrade to `ROOM.getByName(roomId)` with the `userId` in a header.
2. The Room calls `ctx.acceptWebSocket(ws, [seat])` and stores `{ userId, seat }` with `ws.serializeAttachment` (2,048-byte limit). The seat tag lets it find a player's socket after hibernation with `ctx.getWebSockets("A")`.
3. `webSocketMessage` decodes the message with the protocol schema, checks the seat and the turn, and calls `engine.applyMove`.
4. The Room writes the new state and the move log in one storage transaction, adds 1 to `seq`, and sends `game:state_updated` to both sockets.

A Durable Object handles one event at a time, so two moves can never run at once. Updates inside a match need no locks.

Storage tables (SQLite inside the Room):

| Table   | Columns                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `meta`  | `roomId`, `mode`, `rules` (JSON), `status`, `createdAt`, `seats` (JSON)                                                  |
| `state` | One row: `seq`, `board` (JSON of point id to `"A"`, `"B"`, `"AK"`, `"BK"` or null), `turn`, `turnDeadline`, `pendingDam` |
| `moves` | `seq`, `seat`, `path` (JSON), `captured` (JSON), `at`                                                                    |

Timers use the object's single alarm. Keep a short list of deadlines: the turn timeout, each player's reconnect window, and room cleanup. Always set the alarm to the earliest deadline. In `alarm()`, handle whatever is due, then set the next alarm.

For reconnects, the client keeps the last `seq` it saw. On reconnect it sends `room:sync` with that number. It gets back either the missed updates from `moves` or a full snapshot. Use `ctx.setWebSocketAutoResponse` to answer ping messages, so heartbeats do not wake the object.

When the match ends, the Room writes one summary row to D1 and sends `room:closed` with a reason (`win`, `draw`, `forfeit` or `aborted`). It then closes the sockets and sets a cleanup alarm. A few days later, that alarm calls `ctx.storage.deleteAll()`.

## Matchmaking and invites

Give each user their own User Durable Object (`USER.getByName(userId)`). It holds the user's lobby socket, their online status, and one status field: `idle`, `queued`, `invited`, `inviting` or `in_match`. Every queue and invite request for that user goes through this object. That turns rules such as no double queueing and cancelling old invites into simple status checks. Cloudflare's [Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) recommend one object per user or item rather than one global object.

Queue flow:

1. `queue:join { mode }` reaches the User object. If the status is not `idle`, the object rejects it. Otherwise it sets `queued` and calls `MATCHMAKER.getByName("mm:" + mode).join(userId)` over RPC.
2. The Matchmaker keeps a first-in, first-out table. When two users are waiting, it creates a `roomId` and calls `room.init({ mode, rules, seats })`. It then removes both users from the table and calls `markMatched(roomId)` on both User objects.
3. Each User object sets `in_match` and sends `match:found { roomId, opponent }` to its socket. The client then opens the room socket.
4. `queue:leave`, or a lobby disconnect, calls `matchmaker.leave(userId)`. If the user was already matched, the leave fails and the client goes to the room.

Invite flow:

1. A sends `invite:send { to: B, mode }` to A's User object. The object checks that A is `idle`, stores the invite as `pending` with an expiry time, and sets an alarm. It then calls `deliverInvite` on B's User object.
2. B's object sends `invite:received` to B and remembers the invite id.
3. B's `invite:accept` goes to A's User object, which owns the invite. A's object changes `pending` to `accepted` only if A is still `idle`. It then creates the room and tells both players. A late accept, an expired invite or a cancelled one gets `invite:closed` with the reason.
4. If A joins the queue or a match while the invite is pending, A's object cancels the invite in the same step and tells B.

A's object handles accept, expiry and cancel one at a time, so only one of them can ever succeed. This rules out a race between an accept and an expiry.

## Sign-in with Google and GitHub

Write the OAuth code yourself, with no auth library. Use the authorization code flow with PKCE (Proof Key for Code Exchange), and keep sessions in D1. Workers have `fetch` and Web Crypto built in, which is all you need. Two providers take about 300 to 400 lines.

1. `GET /auth/:provider/start`: generate a random `state` and a PKCE verifier with `crypto.getRandomValues`. The challenge is the base64url SHA-256 hash of the verifier (`crypto.subtle.digest`). Put both in a short-lived cookie (HttpOnly, SameSite=Lax) and redirect to the provider. Scopes: Google `openid email profile`, GitHub `read:user user:email`.
2. `GET /auth/:provider/callback`: check that `state` matches the cookie. Then exchange the code at the token endpoint with `fetch`, sending the client secret and the verifier. Clear the state cookie.
3. Identity: for Google, call the userinfo endpoint with the access token. Checking the `id_token` signature against Google's public keys (JWKS) is a later exercise. For GitHub, call `GET /user` and `GET /user/emails` with a `User-Agent` header, which GitHub requires. Use the primary verified email.
4. User record: find or create the user in D1 by provider and provider user id, never by email alone.
5. Session: create a random 32-byte token and store only its SHA-256 hash. Set the `__Host-session` cookie (HttpOnly, Secure, SameSite=Lax, Path=/). Throw away the provider's access token, because the game never calls the provider again.
6. `POST /auth/logout`: delete the session row and clear the cookie.

| D1 table   | Columns                                             | Notes                                                                               |
| ---------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `users`    | `id`, `display_name`, `avatar_url`, `created_at`    | What the lobby and rooms show.                                                      |
| `accounts` | `provider`, `provider_user_id`, `user_id`, `email`  | Unique on (`provider`, `provider_user_id`). One user can link both providers later. |
| `sessions` | `token_hash`, `user_id`, `expires_at`, `created_at` | Look up by hash. Extend `expires_at` when a session is used close to its end.       |

Security checklist:

- [x] The state cookie is `Lax`, not `Strict`. The callback is a redirect from another site, and the browser drops a Strict cookie there.
- [x] `/ws` upgrades check the `Origin` header. Browsers send cookies with WebSocket requests from other sites. Without this check, another site could open a game socket as the user.
- [x] Local dev, preview stages and production each have their own OAuth app and exact callback URL.
- [x] The start and callback routes have rate limits.
- [x] Client secrets live only in the Alchemy stack's secrets, never in the client bundle.

In Effect, each step is an Effect with tagged errors (`StateMismatch`, `TokenExchangeFailed`, `EmailNotVerified`). `Schema` decodes the provider responses, and `Config` supplies the OAuth app settings. The Worker checks the session cookie before any `/ws` upgrade and passes only `userId` to the Durable Object.

## Rendering and audio

Write the renderer yourself, with no 3D library. Build a WebGL2 backend first, then a WebGPU backend that draws the same picture. The scene is one textured board and 32 copies of one stone mesh, so each backend is about 300 lines. Building both is part of the learning goal.

The shared code makes no GPU calls. It builds the camera, the stone mesh, the board texture and the data for each stone as plain `Float32Array`s, and it handles picking. Each backend only turns that data into draw calls, behind one renderer interface (`init`, `setBoardTheme`, `updateStones`, `playCaptureAnim`, `dispose`).

- Math: perspective, lookAt, multiply and invert for 4×4 matrices. This is about 150 lines, or use `gl-matrix` if you want one small dependency.
- Stone mesh: rotate a 2D profile curve around the y axis (a lathe). One vertex buffer serves every stone.
- Instancing: for each stone, store position, scale, color and a lift value for the selected or jumping stone. Update it while a stone moves, and draw each frame with one instanced call.
- Shader: diffuse light plus a soft highlight, and noise in the fragment shader so stones look like pebbles.
- Board: Canvas 2D draws the theme and the 20 lines from `LINES`. The canvas is then uploaded as a texture.
- Shadows: a soft dark disc under each stone instead of shadow maps.
- Picking: cast a ray with the inverse view-projection matrix, find where it hits the board plane `y = 0`, and snap to the nearest point within a set distance.

What differs between the two backends:

| Topic            | WebGL2                                               | WebGPU                                                                            |
| ---------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------- |
| Shader language  | GLSL ES 3.00                                         | WGSL                                                                              |
| Clip-space depth | z from −1 to 1                                       | z from 0 to 1, so it needs its own projection matrix                              |
| Uniform layout   | std140 uniform block                                 | WGSL struct alignment. Make every field a `vec4` so one `Float32Array` fits both. |
| Texture upload   | `UNPACK_FLIP_Y_WEBGL` flips rows                     | No flip option. Flip the UVs or the source.                                       |
| Antialiasing     | `antialias: true` on the context                     | Create a 4× multisample texture and resolve it to the canvas                      |
| GPU loss         | `webglcontextlost` and `webglcontextrestored` events | `device.lost` promise. Create the device and resources again.                     |

Audio: use the Web Audio API and decode every sound once into an `AudioBuffer` at startup. Raise `playbackRate` one step for each extra jump in a multi-jump. Pan each sound with a `StereoPannerNode`, based on where the stone is. Mobile browsers need you to unlock the audio context on the first tap. The Sound section below lists every sound and where it comes from.

## Sound

No audio software or recording is needed. Most sounds are generated from code with [ZzFX](https://github.com/KilledByAPixel/ZzFX), and the stone sounds come from free CC0 packs by [Kenney](https://kenney.nl/assets/ui-audio).

- ZzFX: each sound is one short line of numbers, so Claude can write and adjust it. ZzFX has 20 parameters, needs no sound files, and uses the MIT license. To tune a sound by ear, open the free ZzFX sound designer, move the sliders, and paste the numbers back into the code.
- Kenney packs: "Impact Sounds" for stones and "UI Audio" for clicks. Both are CC0, so credit is optional, but the game credits Kenney anyway. Pick a few impact sounds for each board theme, and play them with a small random pitch change (about 5%) so repeated moves do not sound the same.
- Background music comes later. Claude can write it as code for ZzFXM, the music player built on ZzFX. [Strudel](https://strudel.cc/learn/faq/) is another option, but its license is AGPLv3, so use it only to export audio files and never ship the Strudel library in the game.

| Sound           | When it plays                             | Source                                               |
| --------------- | ----------------------------------------- | ---------------------------------------------------- |
| Select          | A player taps one of their own pieces     | Kenney UI Audio                                      |
| Slide           | A piece moves along a line                | Kenney Impact Sounds, quiet and short                |
| Land            | A piece stops on a point                  | Kenney Impact Sounds, one set per board theme        |
| Capture         | A jumped piece leaves the board           | Kenney impact plus a ZzFX thud                       |
| Multi-jump step | Each extra jump in one turn               | ZzFX, pitch rises with each jump                     |
| Invalid move    | A player taps a point they cannot move to | ZzFX, soft and low                                   |
| Your turn       | The turn passes to this player            | ZzFX ding                                            |
| Timer warning   | The last 5 seconds of a turn              | ZzFX tick                                            |
| DAM             | A player claims the DAM penalty           | ZzFX                                                 |
| King            | A piece becomes a king                    | ZzFX rising chime                                    |
| Win, lose, draw | The match ends                            | ZzFX jingles, later ZzFXM                            |
| Invite          | An invite arrives in the lobby            | ZzFX                                                 |
| Music           | Lobby and match, optional                 | Later: ZzFXM, or an audio file exported from Strudel |

Settings: separate volume sliders for effects and music, and one mute button.

Credits: keep a `CREDITS.md` file from the first downloaded sound. Add each file with its source, author and license when you add it. Use only CC0 or CC BY sounds, and never CC BY-NC, which bans commercial use.

## Browser API learning roadmap

Each step adds browser APIs in the order the game needs them, so every API you learn ends up in the game.

1. Flat board: Canvas 2D, Pointer Events (one handler for mouse, touch and pen), `ResizeObserver` with `devicePixelRatio` for a sharp canvas, and `requestAnimationFrame`.
2. WebGL2 renderer: buffers, vertex array objects, instanced drawing, uniform buffer objects, and textures from a canvas. Reading: [WebGL2 Fundamentals](https://webgl2fundamentals.org/).
3. Rendering off the main thread: `OffscreenCanvas` with `transferControlToOffscreen`, drawn from a dedicated Web Worker. Input stays on the main thread and is posted to the worker.
4. WebGPU renderer: adapter and device, WGSL, bind groups, and render pipelines. Then a compute shader that makes the board textures on the GPU, while the WebGL2 path keeps Canvas 2D. Reading: [WebGPU Fundamentals](https://webgpufundamentals.org/).
5. Sound: the Web Audio API, with `AudioBuffer`, `GainNode` envelopes, `playbackRate` and `StereoPannerNode`.
6. Match lifecycle: WebSocket. Page Visibility, to resync when the tab comes back. Screen Wake Lock, so the phone screen stays on during a match. Notifications for invites while the tab is hidden. Vibration on capture, in Android browsers only, because iOS Safari does not support it. `BroadcastChannel`, so two tabs of the same user cannot both play.
7. Offline and sharing: a Service Worker cache so the game installs as an app, IndexedDB for local games and replays, and Web Share for invite links.
8. Bot: run a game-tree search over the engine in a Web Worker. Move it to WebAssembly later if JavaScript is too slow.

## Key decisions

| Area        | Decision                                                                                                                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Match setup | Players pick the piece-count mode and the rule options (`mustCapture`, `damPenalty`, `king`, `backwardMove`, draw rule, promotion target, forced multi-jump) before they queue or send an invite. The options are then locked. The queue only pairs players who chose the same settings, so the game starts with a few named presets. |
| Rendering   | A hand-written renderer sits behind one interface. The WebGL2 backend comes first and the WebGPU backend second. Both share the camera, mesh, stone data and picking code.                                                                                                                                                            |
| Auth        | Hand-written OAuth (code flow with PKCE) for Google and GitHub, with sessions in D1. The WebSocket is authenticated by a same-origin cookie plus an Origin check in the Worker.                                                                                                                                                       |
| Matchmaking | The User Durable Object owns each user's status. An invite is `pending`, `accepted`, `declined`, `expired` or `cancelled`, and an `invite:closed` event carries the reason.                                                                                                                                                           |
| Room state  | The Room Durable Object's SQLite storage holds the match state, including `seq`, `rules`, `turnDeadline` (absolute time) and `pendingDam`. Board points store `"A"` or `"B"` seats instead of `userId`, keyed by coordinate (`"2,4"`). `remainingStones` is worked out from the board, not stored.                                    |
| Events      | All messages form one Schema tagged union. Events include `game:claim_dam` (the opponent picks 3 pieces), `game:resign` and `game:offer_draw`. Every server message carries `seq`, and `room:closed` carries a `reason`.                                                                                                              |
| Board graph | The board graph is the first thing to build, because every other part depends on it.                                                                                                                                                                                                                                                  |

## Roadmap

Start with design, then build in eight phases. Each phase ends at a gate: something you can play or click through. Rule and UX (user experience) mistakes then show up early, before networking and 3D make them harder to spot.

![Roadmap: nine phases, each with a gate](../images/roadmap.png)

1. Phase 0, design: a final rules sheet with 2 or 3 named presets. A user flow: sign in, lobby, invite or queue, match, result, history. Wireframes, then mockups for 7 screens: landing, lobby, match setup, match, result, history, and settings (theme, stones, sound). The look of the four board themes and the stone styles. A sound list (slide, land, capture, multi-jump, turn alert, win, lose) and timing notes for slide, lift and capture. Gate: the match screen mockup works on phone and desktop, and the rules sheet is agreed.
2. Phase 1, engine and play on one screen: `packages/engine` with `LINES`, setup, `legalMoves`, `applyMove`, and the DAM, king and promotion options. Property tests for rules that must always hold, such as piece counts that only go down. A Canvas 2D board for two players on one screen. Gate: a full game plays to the end, and the tests pass.
3. Phase 2, one online room: an Alchemy stack with the Worker, the Room Durable Object (with hibernation) and D1. Two hard-coded test users, and reconnect with `seq`. Gate: two browsers finish a match on a deployed stage.
4. Phase 3, accounts: hand-written OAuth for Google and GitHub, the D1 tables, OAuth secrets in the stack, and the cookie and Origin checks on `/ws`. Gate: both sign-ins work on a stage, and the security checklist is ticked.
5. Phase 4, invites and queue: the User Durable Object, invites with expiry alarms, then the Matchmaker for each mode. Gate: invites and the queue both start matches. Double queueing and late accepts are rejected.
6. Phase 5, clocks and history: turn deadlines and reconnect windows on the Room alarm, match summaries in D1, a history page, and preview stages for each pull request in CI. Gate: timeouts and disconnects end matches correctly.
7. Phase 6, WebGL2 board and audio: the hand-written WebGL2 renderer, procedural themes, instanced stones, ray picking and Web Audio (learning roadmap steps 2 and 5). Gate: smooth on a mid-range Android phone.
8. Phase 7, WebGPU and worker rendering: `OffscreenCanvas` in a Web Worker, then the WebGPU backend with automatic fallback (learning roadmap steps 3 and 4). Gate: the same picture on both backends.
9. Phase 8, launch: Service Worker, Notifications, Wake Lock, rate limits, and the Workers Paid plan. Gate: a public beta link you can share.

Later: ratings, a bot that reuses the engine, spectators (read-only sockets on the Room), replays in R2.

## Design tools

Use Claude's built-in design and whiteboard tools for most of the design work. Add Penpot if you want design files you own and can edit by hand. Every option except Figma costs nothing beyond your Claude plan.

| Tool                                                       | Use it for                                                                  | How Claude connects                                                                                                                      | Cost                                                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Design                                              | Screen mockups, theme boards, and side-by-side versions of the match screen | Built into Claude                                                                                                                        | Included in your Claude plan                                                                                                            |
| Claude Whiteboard                                          | User flows, the lobby and invite states, and roadmap planning               | Built into Claude                                                                                                                        | Included in your Claude plan                                                                                                            |
| [Penpot](https://help.penpot.app/mcp/)                     | Editable UI files, components, and design tokens to export as CSS variables | Official MCP server. Add `design.penpot.app/mcp/stream` as a custom connector in Claude or in Claude Code. Self-hosting also works.      | Free and open source                                                                                                                    |
| [Excalidraw](https://github.com/excalidraw/excalidraw-mcp) | Quick hand-drawn wireframes and flows                                       | Official remote MCP server. [mcp-excalidraw-server](https://github.com/yctimlin/mcp_excalidraw) saves `.excalidraw` files into the repo. | Free                                                                                                                                    |
| Figma                                                      | Skip it for AI work on the free plan                                        | Official MCP server                                                                                                                      | The [Starter plan](https://developers.figma.com/docs/figma-mcp-server/plans-access-and-permissions) allows only a few MCP calls a month |

The board, stones and sounds are code, not drawings. Claude writes the Canvas 2D texture generators, the shaders and the Web Audio sounds. Use Claude Design to compare how they should look. Keep colors, type and spacing in one token file (`apps/web/tokens.css`) that the mockups and the game both use.

## Risks

| Risk                                                               | Impact                             | What to do                                                                                                                  |
| ------------------------------------------------------------------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Defaults drift from the wikibooks rules                            | Players reject the game as "wrong" | Check every default against the wikibooks page. Keep other regions' rules as options.                                       |
| Alchemy v2 and the Effect libraries for Cloudflare are pre-release | Breaking changes in runtime code   | Pin exact versions. Keep the engine and protocol free of Alchemy, so an upgrade touches only the stack file and the Worker. |
| Two hand-written GPU backends take longer than a library           | The 3D client ships later          | Ship the Canvas 2D board first so the game is playable while the renderers are built.                                       |
| WebGPU missing or unstable on some phones                          | Blank board for those players      | Detect `navigator.gpu` and a working device at start. Fall back to WebGL2, then to Canvas 2D.                               |
| Free plan daily Durable Object limits                              | Requests fail after the daily cap  | Fine for development. Move to Workers Paid before launch.                                                                   |
| One Matchmaker object per mode gets too busy                       | Queue delays at high traffic       | Split by mode and region when needed. Not a problem for the first version.                                                  |

## Sources

- [Katalog Permainan Tradisional Jawa Barat/Dam-Daman](https://id.wikibooks.org/wiki/Katalog_Permainan_Tradisional_Jawa_Barat/Dam-Daman), Wikibuku
- [masisparmo/game-damdaman](https://github.com/masisparmo/game-damdaman), board counts and rules
- [punyasurya/dam-daman](https://github.com/punyasurya/dam-daman), board and rule options
- [Use WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), Cloudflare Durable Objects
- [Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)
- [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) and [limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
- [Workers static assets](https://developers.cloudflare.com/workers/static-assets/)
- [Effect 4.0 release](https://infoq.com/news/2026/11/effect-4-0-release), InfoQ
- [Alchemy](https://alchemy.run/) and [Alchemy v2 docs](https://v2.alchemy.run/)
- [effect-cf README](https://cdn.jsdelivr.net/npm/effect-cf@0.16.0/README.md)
- [ZzFX](https://github.com/KilledByAPixel/ZzFX), sound generator (MIT)
- [Kenney UI Audio](https://kenney.nl/assets/ui-audio), CC0 sound pack
- [Strudel FAQ](https://strudel.cc/learn/faq/), export and license
