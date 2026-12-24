# Tech stack and project structure: Dam-daman

This doc maps each part of [the system design](system-design.md) to a tool, a package and a folder. It also explains the choices that are hard to change later. To run the project on your machine, see [local development](../guides/local-development.md).

## Stack at a glance

| Concern                                  | Choice                                                                                                                                    | Package                                                               | First used in |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------- |
| Language                                 | TypeScript, strict mode                                                                                                                   | `typescript`                                                          | Phase 1       |
| Package manager, scripts and monorepo    | Bun workspaces                                                                                                                            | `bun`                                                                 | Phase 1       |
| Dev environment                          | Nix flake with Bun, Bend 2 and the tools below                                                                                            | `flake.nix`                                                           | Phase 1       |
| Runtime                                  | Cloudflare Workers (workerd)                                                                                                              |                                                                       | Phase 2       |
| Infrastructure as code and local dev     | Alchemy v2                                                                                                                                | `alchemy`, `@alchemy.run/cloudflare`                                  | Phase 2       |
| Backend logic                            | Effect 4                                                                                                                                  | `effect`                                                              | Phase 2       |
| Message schemas                          | Effect Schema                                                                                                                             | `effect`                                                              | Phase 2       |
| D1 access                                | A small `Db` service over the D1 binding, with `query` and `batch`                                                                        | `@alchemy.run/cloudflare`                                             | Phase 3       |
| Room storage access                      | A small `RoomStorage` service over the object's SQLite, through two calls: `exec` and `transaction`                                       | `@alchemy.run/cloudflare`                                             | Phase 2       |
| Rules engine                             | Plain TypeScript, no dependencies                                                                                                         | `@damdaman/engine`                                                    | Phase 1       |
| Frontend build                           | Vite, served from the Worker's `assets` on a deployed stage                                                                               | `vite`                                                                | Phase 1       |
| UI framework                             | Solid 2 (see [the UI framework choice](#use-solid-2-for-the-screens-and-keep-the-board-framework-free))                                   | `solid-js`, `@solidjs/web`                                            | Phase 1       |
| Client state                             | Effect atoms                                                                                                                              | `@effect/atom-solid`                                                  | Phase 1       |
| Languages (English and Bahasa Indonesia) | Paraglide JS: it compiles `apps/web/messages/{en,id}.json` into typed functions. A saved choice, then the browser language, then English. | `@inlang/paraglide-js`                                                | Phase 9       |
| Styles                                   | Plain CSS with custom properties from `tokens.css`                                                                                        |                                                                       | Phase 1       |
| Font                                     | Fredoka, and Grenze Gotisch for titles, self-hosted                                                                                       | `@fontsource-variable/fredoka`, `@fontsource-variable/grenze-gotisch` | Phase 1       |
| Board rendering                          | Our own: Canvas 2D, then WebGL2, then WebGPU                                                                                              | `@damdaman/renderer`                                                  | Phase 1, 6, 7 |
| Sound                                    | Web Audio, ZzFX, Kenney CC0 sounds                                                                                                        | ZzFX copied into `apps/web/src/audio/zzfx.ts` (MIT), no package       | Phase 6       |
| Formal verification of the rules         | Bend 2 proofs                                                                                                                             | `bend`                                                                | Phase 1       |
| Handler checks with service fakes        | Bun's built-in test runner                                                                                                                | `bun test`                                                            | Phase 2       |
| End-to-end tests                         | Playwright on Bun, two browser contexts                                                                                                   | `@playwright/test`                                                    | Phase 2       |
| Lint                                     | oxlint with the Cloudflare preset, plus ast-grep rules for Effect and Solid patterns                                                      | `oxlint`, `@cloudflare/oxlint-config`, `tsrs`, `@ast-grep/cli`        | Phase 1       |
| Format                                   | oxfmt                                                                                                                                     | `oxfmt`                                                               | Phase 1       |
| CI deploy of production                  | GitHub Actions running `alchemy deploy --stage prod`, started by hand                                                                     |                                                                       | Phase 5       |

The language is the one exception to "every choice follows the player": it stays on this device, in localStorage, and the Worker never sees it. `setLocale` saves the choice and reloads the page.

All Effect packages share one version number in Effect 4. Pin `effect` and every `@effect/*` package to the same exact version. Pin Alchemy to an exact version too, because its Effect runtime API can still change.

## Project structure

The repo is one Bun workspace with two apps and three packages.

```
damdaman-games/
├── alchemy.run.ts            the stack: Worker, objects, D1, website, secrets
├── package.json              workspaces (apps/*, packages/*) and root scripts
├── bun.lock                  the lockfile, committed
├── tsconfig.base.json        shared compiler options
├── oxlint.config.ts          lint rules
├── .oxfmtrc.json             format options
├── sgconfig.yml              ast-grep config
├── rules/                    ast-grep rules for Effect patterns
├── rule-tests/               ast-grep rule tests
├── scripts/comment-cap.sh    fails lint when a file gains comment lines
├── .comment-cap              the comment lines each file is allowed
├── .claude/settings.json     Stop hook: format, then lint
├── flake.nix                 dev shell: Bun, Bend 2, ast-grep, Playwright browsers
├── flake.lock
├── .env.example              the variables local dev needs
├── apps/
│   ├── web/                  the browser client
│   │   ├── index.html
│   │   ├── vite.config.ts
│   │   ├── messages/         en.json (base) and id.json: every word the player reads
│   │   ├── project.inlang/   Paraglide project settings (settings.json is committed, cache/ is not)
│   │   ├── public/sounds/    Kenney CC0 files
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── locale.ts     reads the language once at start-up without saving it
│   │       ├── paraglide/    compiled messages and runtime, generated by `bun run messages`, not committed
│   │       ├── tokens.css    design tokens from Phase 0
│   │       ├── app/          routes and screens: landing, lobby, setup, match, friends (Friends.tsx, FriendSheet.tsx, Presence.tsx), history, settings (Settings.tsx, SettingsAccount.tsx, SettingsBoard.tsx, SettingsSound.tsx, SettingsTitles.tsx), rules, privacy
│   │       ├── auth/         sign-in and account API calls (api.ts), the signed-in profile's cache (cache.ts) and hook (use-me.ts), sign-in error messages (signin.ts)
│   │       ├── friends/      the friend lists: API calls (api.ts), the load and write hook with its poll (use-friends.ts), the last list's cache (cache.ts), presence sorting and the poll's timer (presence.ts) and the search card's relation (relation.ts)
│   │       ├── titles/       title plates and their motion (TitlePlate.tsx, plate-art.tsx, plate-motion.ts, fire.ts), the computer's faces (ComputerFace.tsx), new-title cards (NewTitles.tsx), API calls (api.ts) and the computer wins not sent yet (pending.ts)
│   │       ├── ui/           shared components: Button, PlayerCard, TimerRing, LanguageSwitch, Dialog, Toast
│   │       ├── net/          lobby and room sockets, decoding, reconnect, seq check (room-socket.ts), AsyncData for data loaded again
│   │       ├── match/        the match store: server view, local path, animation queue
│   │       ├── audio/        Web Audio setup, ZzFX sounds, sound map
│   │       └── settings/     theme, stone style, volume, saved in localStorage
│   └── worker/               the Cloudflare Worker and its Durable Objects
│       ├── migrations/       D1 migrations: 0001_init.sql and later
│       ├── src/
│       │   ├── index.ts      Worker entry: routes to auth, api and sockets
│       │   ├── namespaces.ts RoomNs, UserNs and MatchmakerNs over the Durable Object stubs
│       │   ├── http/         routes.ts, auth.ts, oauth.ts, dev-match.ts, history.ts, users.ts, friends.ts, socket.ts, respond.ts
│       │   ├── objects/      user.ts, matchmaker.ts, room.ts
│       │   ├── oauth/        one module per provider: github.ts, google.ts
│       │   ├── services/     db.ts and db-d1.ts (Db), rate-limit.ts (RateLimiter, SocketLimiter, InviteLimiter, SearchLimiter), profiles.ts (Profiles), friends.ts (Friends), history.ts (History), room-storage.ts (RoomStorage), user-storage.ts (UserStorage), sockets.ts and sockets-do.ts (Sockets), room-ns.ts (RoomNs), user-ns.ts (UserNs), matchmaker-ns.ts (MatchmakerNs), queue-storage.ts (QueueStorage), rpc-retry.ts (the retry for `RpcFailed`), alarm.ts (Alarm)
│       │   └── domain/       auth.ts, username.ts (username generation), friends.ts (friend requests, friendships and stats), oauth.ts (the provider-generic flow and OAuthConfig), engine.ts (the Effect wrapper around the engine), ids.ts, invite.ts (the invite errors, timers and setup check), matchmaker.ts, matchmaker-key.ts (the `mm:{mode}:{preset}` key), room.ts, user.ts, user-lobby.ts (what the queue and invite handlers share), user-invites.ts (the invite handlers and the alarm), user-status.ts (the user status table and `presenceOf`, as pure functions), view.ts
│       └── test/             service fakes (db-sqlite.ts, room-fakes.ts, user-fakes.ts, queue-fakes.ts, invite-fakes.ts) and handler checks, run by bun test
├── packages/
│   ├── engine/               the rules, pure functions
│   │   ├── src/              board.ts, setup.ts, turns.ts, dam.ts, outcome.ts, index.ts
│   │   └── test/             examples from the rules sheet, run by bun test
│   ├── protocol/             messages and shared types as Effect Schema
│   │   └── src/              ids.ts, setup.ts, errors.ts, client.ts, server.ts, index.ts
│   └── renderer/             the board renderer, no framework
│       └── src/              renderer.ts, shared/, canvas2d/, webgl2/, webgpu/
├── verification/             Bend 2 models of the rules and the rematch window, and the proofs of their laws
├── e2e/                      Playwright tests that play full matches
└── docs/
```

The packages depend on each other in one direction only:

```mermaid
flowchart BT
  engine["packages/engine<br/>no dependencies"]
  protocol["packages/protocol<br/>effect"]
  renderer["packages/renderer<br/>no dependencies"]
  worker["apps/worker<br/>effect, alchemy"]
  web["apps/web<br/>solid, effect"]
  protocol --> engine
  worker --> engine
  worker --> protocol
  web --> engine
  web --> protocol
  web --> renderer
```

These rules keep the arrows pointing one way:

- `engine` and `renderer` import nothing from the workspace. The bot, the client and the Room can all reuse them.
- `protocol` imports only types from `engine`.
- Only `apps/worker` and `alchemy.run.ts` import Alchemy. An Alchemy upgrade touches nothing else.
- `apps/web` never imports from `apps/worker`. The two sides share code only through `protocol`.

Each package exports TypeScript source through `exports` in its `package.json`. Vite and the Worker build the source directly, so the packages need no build step of their own. `tsc --build` checks the whole workspace through project references.

## Where each part of the design lives

| Part of the design                                                                 | Folder                                                                    |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Board, `legalTurns`, `applyTurn`, `claimDam`, `outcome`                            | `packages/engine/src`                                                     |
| `ClientMsg`, `ServerMsg`, `RulesConfig`, IDs                                       | `packages/protocol/src`                                                   |
| HTTP API contract: `DamdamanApi`, `DevApi`, their errors                           | `packages/protocol/src/api.ts`                                            |
| The Worker's `Session` middleware for the contract                                 | `apps/worker/src/http/api.ts`                                             |
| The web client derived from the contract: `runApi`, `runDevApi`                    | `apps/web/src/net/api.ts`                                                 |
| Route table, and the `/auth/dev` and `/api/dev/match` gate                         | `apps/worker/src/http/routes.ts`                                          |
| Dev match: a room for two user ids, until the Matchmaker                           | `apps/worker/src/http/dev-match.ts`                                       |
| Sign-in and sessions: HTTP handlers                                                | `apps/worker/src/http/auth.ts`                                            |
| Sign-in and sessions: user, session and profile queries                            | `apps/worker/src/domain/auth.ts`                                          |
| ID, session token and token hash generation                                        | `apps/worker/src/domain/ids.ts`                                           |
| Socket checks and forwarding                                                       | `apps/worker/src/http/socket.ts`                                          |
| OAuth start and callback, with their rate limits                                   | `apps/worker/src/http/oauth.ts`                                           |
| History API                                                                        | `apps/worker/src/http/history.ts`                                         |
| User search: `GET /api/users/search`                                               | `apps/worker/src/http/users.ts`                                           |
| Friends: the six `/api/friends` routes and the `friendsChanged` notice             | `apps/worker/src/http/friends.ts`                                         |
| Friends: requests, friendships, caps and stats over D1                             | `apps/worker/src/domain/friends.ts`                                       |
| Friends screen, friend sheet and their store                                       | `apps/web/src/app`, `apps/web/src/friends`                                |
| Presence: the dot and label, the sort, the lobby panel and the 20 s poll           | `apps/web/src/app/Presence.tsx`, `apps/web/src/friends/presence.ts`       |
| Titles: plates, new-title cards, computer wins waiting to be sent                  | `apps/web/src/titles`                                                     |
| Username generation: strip, pad, cut and the clash suffix                          | `apps/worker/src/domain/username.ts`                                      |
| User object: its class, bindings and production services                           | `apps/worker/src/objects/user.ts`                                         |
| User object: queue handlers, claim, release and the socket                         | `apps/worker/src/domain/user.ts`                                          |
| User object: the send step, `deliverInvite` to `closeInvite`, the alarm            | `apps/worker/src/domain/user-invites.ts`                                  |
| `Friends.areFriends`: are two players friends (D1)                                 | `apps/worker/src/services/friends.ts`                                     |
| Matchmaker object: its class, bindings and production services                     | `apps/worker/src/objects/matchmaker.ts`                                   |
| Matchmaker object: `join`, `leave` and the pairing loop                            | `apps/worker/src/domain/matchmaker.ts`                                    |
| The Durable Object namespaces as services                                          | `apps/worker/src/namespaces.ts`                                           |
| Room object: its class, bindings and production services                           | `apps/worker/src/objects/room.ts`                                         |
| Room object: `init`, connect, socket messages, game actions                        | `apps/worker/src/domain/room.ts`                                          |
| `applyTurnE` and `claimDamE`: the engine as Effects                                | `apps/worker/src/domain/engine.ts`                                        |
| `MatchView` for one player                                                         | `apps/worker/src/domain/view.ts`                                          |
| Services from [the system reference](system-reference.md#services)                 | `apps/worker/src/services`                                                |
| D1 tables                                                                          | `apps/worker/migrations`                                                  |
| Match store and hints                                                              | `apps/web/src/match`                                                      |
| Lobby store and its actions                                                        | `apps/web/src/lobby`                                                      |
| Rating prompt rules, the rating dialog and its send                                | `apps/web/src/rating`                                                     |
| Invite dialog (the receiver), waiting card (the sender) and the 30 s ring          | `apps/web/src/app/InviteDialog.tsx`, `InviteCards.tsx`, `useCountdown.ts` |
| Tutorial lessons, their source, the guide layer and the lesson card                | `apps/web/src/tutorial`                                                   |
| Lobby socket                                                                       | `apps/web/src/net/lobby-socket.ts`                                        |
| Renderer interface and backends                                                    | `packages/renderer/src`                                                   |
| Sounds                                                                             | `apps/web/src/audio`, `apps/web/public/sounds`                            |
| Design tokens                                                                      | `apps/web/src/tokens.css`                                                 |
| Messages: `en.json` and `id.json`, English is the base                             | `apps/web/messages`                                                       |
| Inlang project for Paraglide (compiled to `apps/web/src/paraglide`, not committed) | `apps/web/project.inlang`                                                 |
| Wake lock, tab ownership, invite notifications, registration                       | `apps/web/src/pwa`                                                        |
| Service Worker (built to `/sw.js`)                                                 | `apps/web/sw`                                                             |
| Web app manifest and icons                                                         | `apps/web/public`                                                         |
| Icon generator (`make-icons.ts`)                                                   | `apps/web/scripts`                                                        |

## Use Effect for the backend and keep the engine plain

The whole backend uses Effect 4. The Worker routes, the three Durable Objects, D1 access, the alarm and every service run as Effect programs. Alchemy's Effect-native Workers and Durable Objects host them: each object builds its services once, from its Durable Object state, and returns its handlers as Effects.

The rules engine is the one exception. It stays plain TypeScript for three reasons:

- The client calls `legalTurns` on every tap to show hints, and a later bot calls it thousands of times for each move. Plain functions over plain data are the fastest and simplest fit.
- The engine has no I/O, no services and no failures other than rule errors. Rule errors come back as `Result` values. Effect's error channel and services would add nothing there.
- Plain functions over plain data are the easiest code to model and prove in Bend 2.

The Room wraps the engine in a thin Effect layer, `apps/worker/src/domain/engine.ts`. This layer turns each `Result` into an Effect with a tagged error, so the rest of the backend sees one style.

This choice is decided. Changing it later would change the shape every caller depends on.

The engine is plain TypeScript, and a Bend 2 model of the rules sits next to it in `verification/`. See [Proofs with Bend 2](#proofs-with-bend-2). The engine stays free of Effect, and the Room wraps it the same way.

## Use Solid 2 for the screens and keep the board framework-free

The board does not need a UI framework. `packages/renderer` draws it on a canvas with its own code, and the renderer never imports a framework. Only the screens around the board need a framework question answered: the lobby, setup, result, history and settings screens, plus the player cards, timer ring, dialogs and toasts on the match screen.

These screens have real UI work: focus handling in dialogs, toasts, lists with empty states, forms for settings and custom rules, and press and hover states that follow the Phase 0 interaction rules. The options:

| Option                                     | For                                                                                                                                       | Against                                                                                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React                                      | You use it every day. `@effect/atom-react` connects Effect atoms to it. Most accessible component and toast libraries target React first. | The largest runtime of the options, at about 55 KB gzipped for React and React DOM.                                                                                           |
| No framework (web components or plain DOM) | Fits the goal of learning browser APIs. The smallest bundle.                                                                              | You write your own rendering, state updates and focus handling for seven screens. That is time away from the renderer and the backend, which are the parts you want to learn. |
| Vue                                        | You know it from Nuxt. `@effect/atom-vue` exists.                                                                                         | Not your daily stack, and fewer libraries for the polish work.                                                                                                                |
| Solid                                      | Small and fast: fine-grained updates with no virtual DOM. `@effect/atom-solid` exists.                                                    | A new framework to learn, and fewer component libraries than React.                                                                                                           |

Decided: Solid 2. The app started on React because it cost the least time, and issue #97 replaced it once the screens were built. Solid updates the DOM in place with no virtual DOM, and its runtime is a fraction of React's. The board, the renderers, Web Audio and the other browser APIs stay plain code in any case, so the switch touched only the screens.

| `bun run build:web`, `main-*.js` | Size      | Gzipped   |
| -------------------------------- | --------- | --------- |
| React 19 (master, 1205498)       | 713.40 kB | 229.10 kB |
| Solid 2                          | 573.34 kB | 190.23 kB |

Effect is most of what is left in the main chunk.

The app does not need a full framework such as Next.js or Remix. It is a single-page app that the Worker serves as static files, and it has six routes. A small router on the History API in `apps/web/src/app/router.ts` is enough. Swap in TanStack Router if the routes grow.

## Use Bun for installs and scripts, and Nix for the dev shell

Bun is the package manager, the workspace tool and the script runner. Production code never runs on Bun: the Worker and the Durable Objects run on workerd, and the client runs in the browser. So Bun's runtime differences from Node.js cannot reach players, and the repo needs no Node.js at all.

| Task                                    | Runs on                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `bun install`, workspaces, the lockfile | Bun                                                                                      |
| Root scripts such as `bun run dev`      | Bun                                                                                      |
| `alchemy dev` and `alchemy deploy`      | Bun                                                                                      |
| Vite dev server and build               | Bun                                                                                      |
| `bun test`                              | Bun                                                                                      |
| Bend 2 proof checks                     | The `bend` CLI, which runs on Bun                                                        |
| Playwright                              | Bun                                                                                      |
| oxlint                                  | A native binary. Bun loads its TypeScript config, and tsrs supplies the type information |
| oxfmt, ast-grep                         | Native binaries, no JavaScript runtime                                                   |
| The Worker and the objects              | workerd                                                                                  |

`flake.nix` gives every machine the same tools: Bun, ast-grep and the Playwright browsers from one pinned nixpkgs revision, plus Bend 2 and its Lean proof kernel. `nix develop` opens the shell. With direnv, the shell opens when you enter the folder. CI installs Determinate Nix on a GitHub-hosted Ubuntu runner and uses the same flake, so CI and your machine run the same versions.

`bend --verdict` checks the proofs with a kernel written in Lean. The flake builds it from the official Lean release, because nixpkgs does not have the exact version Bend needs, and passes it to Bend in `BENDTT`.

The Playwright browsers come from nixpkgs, and the shell sets `PLAYWRIGHT_BROWSERS_PATH` to them. The `@playwright/test` version in `package.json` must match the browser build in nixpkgs. When you update one, update the other in the same commit.

Machines without Nix can install Bun, Bend 2 and Lean by hand, at the versions in `package.json` and `flake.nix`. The flake covers Apple silicon Macs, x86_64 Linux and aarch64 Linux.

## Prove the rules, then play real matches

The repo has no unit test framework such as Vitest. Correctness comes from three layers, and each one covers what the layer above cannot reach.

| Layer            | Tool              | What it covers                                                                   | What it cannot cover                                          |
| ---------------- | ----------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Proofs           | Bend 2            | The rules: every law that must hold for every board and every turn               | Anything outside the engine: sockets, storage, alarms, the UI |
| Handler checks   | `bun test`        | The Worker and object handlers, with in-memory services and `TestClock`          | The real Cloudflare bindings                                  |
| End-to-end tests | Playwright on Bun | Full matches through `alchemy dev`: real workerd, real Durable Objects, local D1 | Rare rule cases, which the proofs already cover               |

### Proofs with Bend 2

Bend 2 is a language with dependent types. A program states laws, and the checker refuses the code until each law has a proof. It compiles to JavaScript and runs on Bun.

The laws to prove are in [the system reference](system-reference.md#laws-to-prove). They include: stone counts never go up, every turn from `legalTurns` passes `applyTurn`, and a turn never changes its input state.

The proofs connect to the engine through a model. `verification/` holds a Bend 2 model of the rules with the proofs, and `packages/engine` stays plain TypeScript, which the client, the Room and a later bot import directly. The model and the TypeScript can drift apart, so every rule change in the engine needs the same change in the model.

`verification/rematch.bend` is a second, smaller model: the Room and the client in the 15 s rematch window, proven to show Rematch on to a client that has every message the Room sent. `verification/rematch-conformance.ts` ties it to the Room and the client code the same way.

This is decided, after a spike that built the board and single-step moves in Bend 2, compiled them to JavaScript and timed them from Bun. The measurements and the reasons are in [the decision](../decisions/engine-and-proofs.md). The other option, the engine itself written in Bend 2 and compiled to JavaScript, stays on record there.

### Handler checks with `bun test`

The design swaps each service for an in-memory fake in tests (see [Tests swap the services, not the graph](system-design.md#tests-swap-the-services-not-the-graph)). `bun test` runs these checks with no extra dependency, since it is built into Bun. Time-based checks use Effect's `TestClock`, not the test runner's timers.

### End-to-end tests with Playwright

Playwright opens two browser contexts, signs in two players with the dev sign-in, and plays matches through `alchemy dev`. These tests are the only check on the real Cloudflare bindings: socket forwarding, Durable Object storage, alarms and D1.

- The tests live in `e2e/`, a workspace package of its own, as `*.e2e.ts` files. The suffix keeps `bun test` from running them. `@playwright/test` is pinned there to 1.64.1, the version of the nixpkgs `playwright-driver` that supplies the browsers.
- `e2e/playwright.config.ts` starts `bun run dev` with `DEV_AUTH=true` and a short clock from `e2e/env.ts` (a 30 s bank, 10 s a move, the still-there check after 12 s), so the timeout test waits 30 s instead of 5 minutes. It fails when something already uses the dev ports, because a running stack has its own clock.
- Each player signs in with `POST /auth/dev` in a context of their own. The route is the one the dev form calls. The form itself shows only under Vite's dev mode, so the tests do not depend on it.
- The board is a canvas with no element for a point. Every renderer backend draws a point on the pixel `layout()` gives it, so a test computes the pixel from the same function and clicks it. The engine chooses each turn, so the tests need no move script.

## Lint and format with oxc

oxlint checks the code, and oxfmt formats it. Both are native binaries from the oxc project.

- oxlint extends `@cloudflare/oxlint-config` and also sets the correctness category to error. The preset turns on type-aware rules, such as `no-unsafe-*`, `no-floating-promises` and `switch-exhaustiveness-check`. tsrs supplies the types for these rules, so a full lint takes about a minute where `tsc --build` takes under a second. The config is `oxlint.config.ts`, and Bun loads it.
- `tools/oxlint/anti-slop/` holds the anti-slop rules the preset lacks, such as `no-unknown-parameters`: a function takes a parsed domain type, not `unknown`. Its `UPSTREAM.md` records the source and the local changes.
- Each rule the project turns off or narrows has its reason beside it in `oxlint.config.ts`. Read the reasons before you change one.
- tsrs is a beta. Pin its exact version, and update it on purpose. When tsrs and `tsc` disagree about a type, `tsc` decides. An autofix from `no-unnecessary-type-assertion` can remove a cast that `tsc` needs.
- oxfmt formats TypeScript, TSX, JSON, CSS and Markdown, with tabs for indentation. Its options are in `.oxfmtrc.json`.
- The ast-grep rules check Effect patterns that oxlint has no rules for, such as error handling inside an `Effect.gen` body.

oxfmt is still in beta. Pin its exact version, and update it on purpose. A new version can change the format of existing code, so run it on the whole repo in its own commit after an upgrade.

## Effect modules in use

Effect 4 keeps some modules under an unstable import path that may change in minor releases. Import paths can differ between versions, so follow the paths in the pinned version's docs.

| Need                         | Effect module                                         |
| ---------------------------- | ----------------------------------------------------- |
| Services, layers, errors     | `Effect`, `Layer`, `Context`, `Data`                  |
| Message and storage decoding | `Schema`                                              |
| Worker HTTP routes           | The HTTP server modules                               |
| D1 queries                   | The `Db` service: `query` and `batch`                 |
| Room SQLite queries          | The `RoomStorage` service: `exec` and `transaction`   |
| Client state                 | Atoms, with `@effect/atom-solid`                      |
| Client sockets               | None: the browser `WebSocket`, with `Schema` decoding |
| Handler checks               | `TestClock` and in-memory service layers              |

## One OAuth app for each stage

Local dev and production each have their own OAuth app with each provider, and each app has one exact callback URL: `<that stage's APP_ORIGIN>/auth/<provider>/callback`. Local dev uses `http://localhost:5173/auth/<provider>/callback` ([local development](../guides/local-development.md)). Production never reuses the local OAuth apps' client ID and secret, because a provider redirects to the registered callback URL only. Set production's `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_ORIGIN` when you deploy it. Alchemy binds the secrets to that stage's Worker only.

## Deploy production

`bun run deploy:prod` builds the site and runs `alchemy deploy --stage prod`. The Worker serves it at `https://damdaman.rangga.site`, on a custom domain whose zone (`rangga.site`) is already in the Cloudflare account. Without `APP_DOMAIN`, a stage keeps its `workers.dev` address, as `alchemy dev` and personal stages do.

- Copy `.env.prod.example` to `.env.prod` and fill in the four OAuth values. The script reads only that file. Bun loads `.env` into every script, and `.env` has `SESSION_COOKIE_SECURE=false`, so the script clears the local-only variables first.
- Alchemy reads the values from the environment at deploy time and binds the secrets to the Worker. Nothing is set by hand in the Cloudflare dashboard, and a deploy with an empty value removes that provider's sign-in routes.
- `.github/workflows/deploy.yml` deploys the same way from GitHub. It runs by hand from the Actions tab and never on a push. It uses a GitHub environment named `prod`. Add required reviewers to it if a deploy should wait for approval.
  - Variables: `APP_DOMAIN` and `APP_ORIGIN`.
  - Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `OAUTH_GITHUB_CLIENT_ID` and `OAUTH_GITHUB_CLIENT_SECRET`. GitHub refuses secret names that start with `GITHUB_`, so the workflow copies the last two into `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env.prod`.
- `deploy:prod` sets `ALCHEMY_STATE=cloudflare`, so the prod stage keeps its state in a Worker in the Cloudflare account, and the laptop and CI share it. `bun run dev` and `bun run deploy` keep their state in `.alchemy`, so local work needs no Cloudflare account.

The rate limits are Cloudflare Rate Limit bindings, declared in the Worker's init and the User object's init. They are platform bindings, not packages. Each binding has one limit and a namespace id that is unique in the account:

| Binding         | Declared in | Limit                   | Key       | Namespace id |
| --------------- | ----------- | ----------------------- | --------- | ------------ |
| `SIGN_IN_LIMIT` | Worker      | 10 requests in 60 s     | Client IP | 1001         |
| `SOCKET_LIMIT`  | Worker      | 60 upgrades in 60 s     | User id   | 1002         |
| `INVITE_LIMIT`  | User object | 5 `invite:send` in 60 s | User id   | 1003         |
| `SEARCH_LIMIT`  | Worker      | 20 searches in 60 s     | User id   | 1004         |

## Versions to pin

Set these in the root `package.json` when Phase 1 starts, then change them only on purpose:

- `packageManager`: the exact Bun version, such as `bun@1.x.y`
- `bend`: the exact Bend 2 version, set by the pinned commit of the `bend` input in `flake.nix` (2.0.40 now)
- `leanVersion` and its checksums in `flake.nix`: the `LEAN_VERSION` of the pinned Bend (4.34.0 now). Change them together with `bend`
- `flake.lock`: the nixpkgs revision that provides Bun and the other tools
- `effect` and every `@effect/*` package: one exact version
- `alchemy` and `@alchemy.run/cloudflare`: one exact version
- `@inlang/paraglide-js`: one exact version (3.5.0 now). The message format plugin it loads at compile time is pinned in the CDN URL in `apps/web/project.inlang/settings.json` (`@inlang/plugin-message-format@4.6.0` now)
- `compatibility_date` for the Worker, set as `compatibility.date` in `apps/worker/src/index.ts`
