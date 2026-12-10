# Local development: Dam-daman

The whole game runs on your machine with no Cloudflare account. `alchemy dev` runs the Worker and all three Durable Objects in workerd, the same runtime as production, with a local D1. Vite serves the client with hot reload.

## What runs where

```mermaid
flowchart LR
  subgraph Browser["Your browsers"]
    P1["Player 1<br/>normal window"]
    P2["Player 2<br/>private window"]
  end
  subgraph Dev["bun run dev"]
    Vite["Vite dev server<br/>localhost:5173"]
    subgraph Workerd["workerd, started by alchemy dev"]
      W["Worker<br/>localhost:1337"]
      DO["User, Matchmaker and Room objects"]
      D1[("Local D1")]
    end
  end
  P1 --> Vite
  P2 --> Vite
  Vite -- "proxies /api, /auth, /ws" --> W
  W --> DO
  W --> D1
  DO --> D1
```

The browser only talks to `localhost:5173`. Vite forwards `/api`, `/auth` and `/ws` to the Worker. The client and the Worker then share one origin, as in production, so cookies and the Origin check behave the same way.

| Service                           | Address                 | Runs in                      |
| --------------------------------- | ----------------------- | ---------------------------- |
| Client                            | `http://localhost:5173` | Vite                         |
| Worker                            | `http://localhost:1337` | workerd                      |
| User, Matchmaker and Room objects | Inside the Worker       | workerd, with SQLite storage |
| D1                                | Inside the Worker       | Local SQLite simulator       |

## Prerequisites

The recommended setup is Nix. `flake.nix` provides every tool at a pinned version: Bun, Bend 2, the Lean proof kernel behind `bun run verify`, ast-grep and the Playwright browsers. The first `nix develop` downloads Lean, about 550 MB, and builds the kernel.

1. Install Nix with flakes turned on.
2. In the repo folder, run `nix develop`. With direnv installed, run `direnv allow` once instead, and the shell opens each time you enter the folder.

Without Nix, install these by hand. Intel Macs need this too, because nixpkgs dropped x86_64-darwin and the flake does not cover them:

- Bun, the version named in `packageManager` in the root `package.json`
- Bend 2, the version in the `bend` input of `flake.nix`. Check yours with `bend version`.
- For `bun run verify`, Lean, the version in `leanVersion` in `flake.nix`, installed with [elan](https://github.com/leanprover/elan)
- Git

On macOS, Bend also needs the Xcode command line tools.

Docker and a Cloudflare account are not needed for local development.

## Set up

1. Clone the repo and install the dependencies:

   ```sh
   git clone https://github.com/derangga/damdaman-games
   cd damdaman-games
   nix develop
   bun install
   ```

2. Copy the example environment file:

   ```sh
   cp .env.example .env
   ```

3. Start everything:

   ```sh
   bun run dev
   ```

   The output looks similar to this. Alchemy creates the D1 database and starts the Worker, then starts Vite:

   ```
   [DB] created (local)
   [Web] ready at http://localhost:5173
   [Worker] ready at http://localhost:1337
   { api: 'http://localhost:1337', web: 'http://localhost:5173' }
   ```

4. Open `http://localhost:5173`.

`alchemy dev` applies the D1 migrations in `apps/worker/migrations` each time it starts. `alchemy.run.ts` runs Vite as a plain dev command (`Command.Dev`), because `Cloudflare.Website.Vite` starts its dev server through `node`, and this repo has none. Vite allows one dev server per project, so stop `bun run dev:web` before `bun run dev`.

## Sign in locally

Two ways to sign in work locally.

### Dev sign-in, for most work

Set `DEV_AUTH=true` in `.env`. The landing page then shows a dev sign-in form, under the Google and GitHub buttons, that takes any display name. After it signs you in, the app goes to the lobby. The form calls `POST /auth/dev`, which creates a new user (with no account row) and a session the same way as a real sign-in, then sets the session cookie. `GET /api/me` returns the signed-in user's `userId`, `name`, `avatarUrl` and `provider` (`google`, `github`, or `null` for a dev user), or 401. Signing in twice with one name makes two users.

`alchemy deploy` loads `.env` for every stage, so `DEV_AUTH` alone does not open the route. The Worker registers `/auth/dev` and `/api/dev/match` only when `DEV_AUTH` is `true` and the stack runs under `alchemy dev` (Alchemy's `ALCHEMY_DEV`). A deployed stage has no such route even with `DEV_AUTH=true` in `.env`. A test in `apps/worker/test` checks that the routes built for a deployed stage answer `POST /auth/dev` and `POST /api/dev/match` with 404. The form itself shows only under Vite's dev server (`import.meta.env.DEV`).

### Real Google and GitHub sign-in

To test the real OAuth flow, create one OAuth app with each provider, only for local development:

| Provider | Callback URL                                 |
| -------- | -------------------------------------------- |
| GitHub   | `http://localhost:5173/auth/github/callback` |
| Google   | `http://localhost:5173/auth/google/callback` |

Put the client IDs and secrets in `.env`. Never use the production OAuth apps locally, because their callback URLs point to production.

A provider with an empty or unset client ID or secret has no routes: `GET /auth/github/start` or `GET /auth/google/start` answers 404, and the Worker boots as before. GitHub and Google are set up apart, so one can run without the other. The callback URL the Worker sends is the first `APP_ORIGIN` entry plus `/auth/<provider>/callback`. Vite proxies `/auth` to the Worker, so the browser sees the origin on port 5173. The Worker reads the values in its init, and Alchemy binds them as Worker secrets.

The Worker limits the sign-in routes to 10 requests in 60 seconds for each client address, counting start and callback together. Under `alchemy dev` requests carry no `cf-connecting-ip`, so every local request shares one key. After 10 sign-in requests in a minute, `/auth/<provider>/start` answers 429 and `/auth/<provider>/callback` redirects to `/?signin_error=rate_limited`. Wait 60 seconds and try again.

## Play a match with two players

Each player needs their own session cookie, so use two separate browser sessions: a normal window and a private window, or two browser profiles. Sign in with the dev sign-in form, `alice` in one and `budi` in the other. A signed-in player who opens the landing page goes straight to the lobby.

### Queue

1. In both windows press Play in the lobby, pick the same stones and the same rules (Klasik, Wajib makan or Raja terbang), and press "Find a match". Custom rules cannot be queued.
2. The first window shows "Looking for a player" with a "Leave the queue" button. The second window pairs with it at once.
3. Both windows go to `/match?room=rm_...`: the Matchmaker puts them in the same room.

Players who picked different stones or rules wait for each other and never pair.

### Invite a friend

1. Make the two players friends first: in alice's window open Friends and search for budi's exact username, then accept the request in budi's window. Keep budi's lobby open, so alice sees budi as online.
2. In alice's window open Friends, tap budi's row, and press "Invite to play". Setup shows "Playing with budi" and one button, "Send invite". Pick the rules (Custom shows every option) and press it.
3. Alice's lobby shows a waiting card with budi's name, a 30-second ring and Cancel. Budi's window, on any screen, shows a dialog with alice's name, the rules, the same ring, Decline and Accept. Escape declines.
4. Press Accept: both windows go to the match. Decline, Cancel or letting the 30 seconds run out each show a plain message in the window it concerns.

An invite to a friend who is in a match or the queue closes as busy. The lobby's "Friends online" panel has the same "Invite to play" button for each friend who can take an invite.

### Without the lobby

To start a match by hand, use the dev panel at the bottom of the lobby page (`DEV_AUTH=true` and `bun run dev`):

1. Open `http://localhost:5173` in a normal window and sign in as `alice` with the dev sign-in form. The app goes to the lobby, and the panel shows alice's user id with a Copy button.
2. Open the same address in a private window, or in a second browser profile, and sign in as `budi` the same way. Copy budi's user id from budi's lobby.
3. In alice's window, paste budi's id under "Opponent's user id" and press "Start a dev match". The window goes to `/match?room=rm_...`: alice plays seat A and moves first.
4. Open the same `/match?room=rm_...` address in budi's window. Budi plays seat B, and each player sees their own side at the bottom.

The panel calls `POST /api/dev/match` with `{ "opponent": "us_..." }`. It makes a new room for the caller (seat A) and the opponent (seat B), klasik with 16 stones, and answers `{ "roomId": "rm_..." }`. The route has the same gate as `/auth/dev`: no `DEV_AUTH` or no local dev means 404. `/match` with no `room` is still the one-screen game, and `bun run dev:web` runs it with no Worker.

To test a disconnect, close the match tab in one window and reopen the same address within 60 seconds. The Room sends the same board again as a snapshot. Dropping the connection (for example with the browser's offline mode) retries after 0.5, 1, 2, then every 4 seconds, and a tab that comes back to the foreground sends `room:sync`. A second tab for the same seat closes the first with a message. To test a timeout, set `BANK_SECONDS` low and let a player's bank run out: the player to move loses by timeout. To test the still-there check, wait `AFK_CHECK_SECONDS` (60 by default) on your turn: a dialog asks whether you are still there, and the other tab shows that the Room is waiting. Leave it unanswered for `AFK_ANSWER_SECONDS` (15 by default) to lose as abandoned. To test a disconnect loss, close one match tab and keep it closed past the reconnect window: the other tab shows the player as away with a countdown, and then the match ends. With the defaults the reconnect window (60 s) usually ends first, because the bank is 5 minutes. A match where one player never opens the match page ends as cancelled 30 seconds after the room starts.

## Environment variables

`.env.example` lists every variable. `.env` is ignored by Git.

| Variable                                   | Local value                      | Used for                                                                                                                             |
| ------------------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `DEV_AUTH`                                 | `true`                           | Turns on the dev sign-in route, under `alchemy dev` only                                                                             |
| `APP_ORIGIN`                               | `http://localhost:5173`          | The Origin the Worker accepts for sockets, and the base for OAuth callback URLs                                                      |
| `SESSION_COOKIE_SECURE`                    | `false`                          | Local cookies are `session`, without the `__Host-` prefix and the `Secure` flag. Deployed stages use `__Host-session` with `Secure`. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | From your local GitHub OAuth app | Real GitHub sign-in. Empty means no GitHub routes.                                                                                   |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From your local Google OAuth app | Real Google sign-in. Empty means no Google routes.                                                                                   |
| `BANK_SECONDS`                             | `300`                            | Each player's time for the whole match, a whole number above 0. Set it lower to test timeouts faster.                                |
| `INCREMENT_SECONDS`                        | `5`                              | Time added to the mover's bank after each move, a whole number of 0 or more                                                          |
| `AFK_CHECK_SECONDS`                        | `60`                             | How long the player to move can do nothing before the still-there check, a whole number above 0                                      |
| `AFK_ANSWER_SECONDS`                       | `15`                             | How long the player has to answer the check, a whole number above 0                                                                  |
| `RECONNECT_SECONDS`                        | `60`                             | Reconnect window, a whole number above 0                                                                                             |

Timer lengths come from `Config` in the Worker. The clock defaults are `CLOCK` in `packages/protocol/src/setup.ts`, the numbers the rules page and the tutorial show. Deployed stages do not set the clock values or `RECONNECT_SECONDS`, so they always use the defaults.

## Scripts

| Command               | What it does                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev`         | Starts `alchemy dev`: workerd with the Worker, objects and local D1, plus the Vite dev server                                                                 |
| `bun run dev:lan`     | The same as `bun run dev`, with Vite listening on all network interfaces so a phone can connect                                                               |
| `bun run dev:web`     | Starts only Vite, for the one-screen game in Phase 1. Needs no Worker.                                                                                        |
| `bun run verify`      | Checks the Bend 2 proofs of the rules and the rematch window, then compares each compiled model with the code it describes                                    |
| `bun run test`        | Runs the handler checks and engine examples with `bun test`                                                                                                   |
| `bun run test:e2e`    | Starts `bun run dev` and runs the Playwright tests, which play matches in two browser contexts                                                                |
| `bun run messages`    | Compiles `apps/web/messages` into `apps/web/src/paraglide`. `typecheck`, `lint` and `test` run it first, and the Vite plugin runs it on every build and save. |
| `bun run typecheck`   | Runs `tsc --build` on the whole workspace                                                                                                                     |
| `bun run lint`        | Runs oxlint and the ast-grep rules                                                                                                                            |
| `bun run format`      | Formats the repo with oxfmt. `bun run format:check` only reports differences, for CI.                                                                         |
| `bun run db:reset`    | Deletes `.alchemy/local`: the local D1 data and the objects' local storage. Alchemy's state stays.                                                            |
| `bun run deploy`      | Deploys your personal stage with `alchemy deploy`. Needs a Cloudflare account.                                                                                |
| `bun run deploy:prod` | Deploys the `prod` stage to damdaman.rangga.site from `.env.prod`. See [Deploy production](../architecture/tech-stack.md#deploy-production).                  |

Claude Code sessions in this repo run a Stop hook (`.claude/settings.json`). It formats the repo and runs lint, and it feeds any lint errors back to Claude. The hook needs `bun` on your PATH, which the Nix shell provides.

## Work on one part at a time

| You are working on           | Run                                                                     | Notes                                                               |
| ---------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| The rules engine             | `bun run verify`, and `bun test --watch packages/engine`                | No server needed                                                    |
| The board, screens or sounds | `bun run dev:web`                                                       | Uses the one-screen mode with a local opponent                      |
| The Worker or an object      | `bun run dev`, and `bun test --watch apps/worker` in a second terminal  | Alchemy reloads the Worker when you save                            |
| A full flow                  | `bun run dev`, then two browser windows                                 | See [Play a match with two players](#play-a-match-with-two-players) |
| A renderer backend           | `bun packages/renderer/dev/serve.ts`, then open `http://localhost:3111` | See [Compare the renderer backends](#compare-the-renderer-backends) |

### Compare the renderer backends

The renderer dev page draws both boards with one backend. With no `?backend` it draws in a worker, choosing WebGPU, then WebGL2, then Canvas 2D. `?backend=webgpu`, `?backend=webgl2` or `?backend=canvas2d` forces that backend on the main thread. `?theme=` and `?style=` pick the look. `?still` shows a fixed position with no animation, and the page sets `data-ready` on `<html>` once the picture is steady.

The Phase 7 gate checks that WebGPU and WebGL2 draw the same picture. Use a browser with WebGPU and the same window size for both:

1. Screenshot `http://localhost:3111/?backend=webgpu&still&theme=toy&style=glossy` after `html[data-ready]` appears.
2. Screenshot the same URL with `backend=webgl2`.
3. Run `bun packages/renderer/dev/compare.ts webgpu.png webgl2.png`. It prints the mean difference and the share of pixels that differ by more than 16 of 255. It exits 1 when more than 1% differ (`--max=` changes the limit).

Repeat for each theme and for `style=paper`. On macOS, `agent-browser --webgpu` takes the screenshots headless. To check the fallback, start Chrome with `--disable-features=WebGPUService,WebGPU`: the default page must draw the same picture as WebGL2, with no console error.

## Test on a phone

The Phase 6 gate is a smooth board on a mid-range Android phone, so test on a real phone early.

1. Find your computer's address on the local network, for example `192.168.1.20`.
2. Start the dev servers with Vite listening on all network interfaces: `bun run dev:lan`.
3. Add `http://192.168.1.20:5173` to `APP_ORIGIN` in `.env`, separated from the first origin by a comma.
4. Open `http://192.168.1.20:5173` on the phone.

The phone is on plain HTTP, so some browser APIs that need a secure context stay off: Screen Wake Lock and the Service Worker. To test those, use a tunnel such as `cloudflared tunnel --url http://localhost:5173`. The Service Worker runs only in a production build: see [Test the installable app](#test-the-installable-app).

## Test the installable app

The Service Worker, the web app manifest, Screen Wake Lock, invite notifications and the two-tab rule are the Phase 8 browser features. `vite dev` registers no Service Worker, so hot reload is untouched and a stale cache never hides a change. The worker is part of the production build only (`import.meta.env.PROD`):

```sh
bun run build:web
bunx --bun vite preview apps/web
```

Open the preview address, usually `http://localhost:4173`. `localhost` counts as a secure context, so the worker, Wake Lock and notifications all work there. `vite preview` reuses `server.proxy`, so `/api`, `/auth` and `/ws` go to the Worker on port 1337. Start `bun run dev` first, add `http://localhost:4173` to `APP_ORIGIN` in `.env` and restart it, and the preview plays the whole game with the built files and the Service Worker. `cloudflared tunnel --url http://localhost:4173` gives a phone an HTTPS address for the preview. A deployed stage serves the same build (see [Serve the built site](#serve-the-built-site)).

What to check, in Chrome DevTools, Application tab:

- Manifest: the name, the colors and the 192, 512 and maskable icons show with no warning, and "Installability" has no error.
- Service Workers: `/sw.js` is activated. Cache Storage holds one cache, `damdaman-<build>`, with `/`, `/manifest.webmanifest` and every file the build put in `/assets` (scripts, styles, the fonts and the render worker). The build writes that list into `sw.js`. Tick "Offline" and reload: the app shell still opens. Requests to `/api/`, `/auth/` and `/ws` never appear in the cache, because the worker does not touch them.
- A new build: run `vite build` again and reload. The new worker waits (it does not skip waiting, so an open page never loses the files of its build). Close every tab of the app, or press "skipWaiting" in the panel. The new worker then deletes the old `damdaman-*` cache.
- Wake Lock: leave a match in play on a phone, or a laptop on battery, and the screen stays on. It is let go when the result shows, and asked for again when you come back to the tab. A browser without the API, or one that refuses the request, plays on with no message.
- Notifications: the lobby asks for the permission on your first click or key press there (Firefox and Safari only show the prompt after one). The Sound and notifications screen in Settings has a "Notify me about invites" switch, an "Allow notifications" button while you have not decided, and a note on how to allow them in the browser once they are blocked. With the lobby tab in the background, an invite from the other window shows "<name> invites you" (through the Service Worker, so it also works on Android). A tap focuses the tab, or opens the app if no tab is open. The same invite does not notify twice.
- Two tabs: open one match in two tabs of one window. The second tab shows "This match is open in another tab." Press "Play here instead" and the first tab shows the message.

To clear the worker after testing: Application, Service Workers, Unregister, then Application, Storage, "Clear site data". Or run `navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => r.unregister()))` and `caches.keys().then((all) => all.forEach((k) => caches.delete(k)))` in the console.

The icons in `apps/web/public/icons` come from `bun apps/web/scripts/make-icons.ts`. It draws them from the colors in `src/tokens.css` and writes the PNGs by hand with `node:zlib`, so nothing is downloaded. Run it only after you change the drawing, and commit the PNGs.

## Serve the built site

`bun run build:web` writes the site to `apps/web/dist/client`. The Worker serves that folder through its `assets` setting in `apps/worker/src/index.ts`, so a deployed stage has one origin for the site and the API. `/api/*`, `/auth/*` and `/ws/*` reach the Worker first. Any other path that matches no file, such as a deep link like `/friends`, gets `index.html`. The asset layer answers `/sw.js` with `Cache-Control: max-age=0, must-revalidate`, so a new build reaches the browser on the next load.

Run `bun run build:web` before `alchemy deploy`. A deploy with no `dist/client` ships a site with no files. `alchemy dev` only logs "Could not read assets directory" and works as before, because Vite serves the client there.

## Add a message

Every word the player reads lives in `apps/web/messages/en.json` (the base language) and `apps/web/messages/id.json`. Code reads them through `m`, so a missing or misspelled message fails the typecheck.

1. Add the key to `en.json` and to `id.json`. Use `snake_case`, start with the screen (`settings_mute`), and keep both files in the same order.
2. Write a placeholder as `{name}` in both languages, for example `"Signed in with {provider}"`.
3. Run `bun run messages`, or leave `bun run dev:web` running, which compiles on every save.
4. Import `m` and call the message: `import { m } from "../paraglide/messages.js"`, then `m.settings_mute()` or `m.settings_signed_in_with({ provider })`.

Rules:

- Do not translate preset names or game terms: Klasik, Wajib makan, Raja terbang, DAM, gunungan and ngeracik read the same in both languages. Translate only the line that explains them.
- A count uses a plural message, as `stones_count` does: `declarations` names the input and applies `plural`, `selectors` picks it, and `match` holds one text per case (`countPlural=one`, and `countPlural=*` for the rest). Indonesian has one form, so its `match` holds only `countPlural=*`. Call it with the number: `m.stones_count({ count: 16 })`.
- Dates and times go through `Intl` with the current locale (`history/format.ts`). Do not format them by hand.
- A tag or code from the server maps to a message on the client (`app/lobby-messages.ts`). The server's own `message` is for logs and is never shown.
- Do not use " · " between parts of a text. Use a comma or start a new sentence.
- A test that needs the other language calls the message with a locale, `m.key({}, { locale: "id" })`, or wraps the call in `inLocale("id", () => ...)` from `apps/web/test/locale.ts`. `apps/web/test/screens.test.ts` renders each screen under `id` and fails on any English message.
- A table of labels holds the message function, not its text: `{ label: m.nav_play }`, called as `label()`. The text is then read when it is drawn.
- `apps/web/test/i18n.test.ts` fails when the two files differ in keys or placeholders, or when an Indonesian message is the same as its English one.
- `apps/web/src/paraglide` is generated and not committed. It is ignored by git, oxlint and oxfmt. The first compile of a fresh clone fetches the message format plugin from the CDN named in `apps/web/project.inlang/settings.json`, so it needs a network once.

The language is picked by a saved choice, then the browser language, then English. To try the other language, use the toggle on the landing page or the Language block in Settings. The page reloads, which is intended. The end-to-end tests pin the browser to `en-US`, so the English selectors hold on a machine set to Indonesian.

## Run the end-to-end tests

Stop `bun run dev` first. `bun run test:e2e` starts its own stack with a short clock (a 30 second bank, 10 seconds a move and the still-there check after 12 seconds), and it fails when the dev ports are taken. Run it inside `nix develop`, which provides the browsers. The tests sign in their own players with new names, so they need no reset, but each run leaves its players and matches in the local D1.

To use a stack that is already running, set `E2E_REUSE=true` and the four clock variables to the values that stack uses (`e2e/env.ts` lists them). Leftover waiting players on a long-running stack can pair with a test player, so a clean stack is the reliable way.

## Reset local data

Alchemy keeps local D1 data and Durable Object storage under `.alchemy/local`. To start from an empty database:

```sh
bun run db:reset
bun run dev
```

## Troubleshooting

| What you see                                         | Cause                                                                          | Fix                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| The socket closes with 403                           | The page's origin is not in `APP_ORIGIN`                                       | Add the origin to `APP_ORIGIN` and restart `bun run dev`               |
| Signed in, but the socket closes with 401            | The browser blocked the cookie, often in Safari with a `Secure` cookie on HTTP | Check that `SESSION_COOKIE_SECURE=false` in `.env`                     |
| Both windows show the same player                    | Both windows share one cookie                                                  | Use a private window or a second browser profile for the second player |
| `Found another Vite dev process for this project`    | `bun run dev:web` or another Vite is still running                             | Stop it, then run `bun run dev` again                                  |
| A table is missing in D1                             | A new migration was not applied                                                | Restart `bun run dev`, or run `bun run db:reset`                       |
| A Room acts on old state after you change its schema | The Room still has storage from before the change                              | Run `bun run db:reset`                                                 |
