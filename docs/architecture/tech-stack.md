# Tech stack and project structure: Dam-daman

This doc maps each part of [the system design](system-design.md) to a tool, a package and a folder. It also explains the choices that are hard to change later. To run the project on your machine, see [local development](../guides/local-development.md).

## Stack at a glance

| Concern                               | Choice                                                                                              | Package                              | First used in |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------- |
| Language                              | TypeScript, strict mode                                                                             | `typescript`                         | Phase 1       |
| Package manager, scripts and monorepo | Bun workspaces                                                                                      | `bun`                                | Phase 1       |
| Dev environment                       | Nix flake with Bun, Bend 2 and the tools below                                                      | `flake.nix`                          | Phase 1       |
| Runtime                               | Cloudflare Workers (workerd)                                                                        |                                      | Phase 2       |
| Infrastructure as code and local dev  | Alchemy v2                                                                                          | `alchemy`, `@alchemy.run/cloudflare` | Phase 2       |
| Backend logic                         | Effect 4                                                                                            | `effect`                             | Phase 2       |
| Message schemas                       | Effect Schema                                                                                       | `effect`                             | Phase 2       |
| D1 access                             | Effect SQL for D1                                                                                   | `@effect/sql-d1`                     | Phase 3       |
| Room storage access                   | Effect SQL for Durable Object SQLite                                                                | `@effect/sql-sqlite-do`              | Phase 2       |
| Rules engine                          | Plain TypeScript, no dependencies                                                                   | `@damdaman/engine`                   | Phase 1       |
| Frontend build                        | Vite                                                                                                | `vite`                               | Phase 1       |
| UI framework                          | React (see [the UI framework choice](#use-react-for-the-screens-and-keep-the-board-framework-free)) | `react`, `react-dom`                 | Phase 1       |
| Client state                          | Effect atoms                                                                                        | `@effect/atom-react`                 | Phase 1       |
| Styles                                | Plain CSS with custom properties from `tokens.css`                                                  |                                      | Phase 1       |
| Font                                  | Fredoka, self-hosted                                                                                | `@fontsource-variable/fredoka`       | Phase 1       |
| Board rendering                       | Our own: Canvas 2D, then WebGL2, then WebGPU                                                        | `@damdaman/renderer`                 | Phase 1, 6, 7 |
| Sound                                 | Web Audio, ZzFX, Kenney CC0 sounds                                                                  | `zzfx`                               | Phase 6       |
| Formal verification of the rules      | Bend 2 proofs                                                                                       | `bend`                               | Phase 1       |
| Handler checks with service fakes     | Bun's built-in test runner                                                                          | `bun test`                           | Phase 2       |
| End-to-end tests                      | Playwright on Bun, two browser contexts                                                             | `@playwright/test`                   | Phase 2       |
| Lint                                  | oxlint, plus ast-grep rules for Effect patterns                                                     | `oxlint`, `@ast-grep/cli`            | Phase 1       |
| Format                                | oxfmt                                                                                               | `oxfmt`                              | Phase 1       |
| CI and preview stages                 | GitHub Actions running `alchemy deploy`                                                             |                                      | Phase 5       |

All Effect packages share one version number in Effect 4. Pin `effect` and every `@effect/*` package to the same exact version. Pin Alchemy to an exact version too, because its Effect runtime API can still change.

## Project structure

The repo is one Bun workspace with two apps and three packages.

```
damdaman-games/
├── alchemy.run.ts            the stack: Worker, objects, D1, website, secrets
├── package.json              workspaces (apps/*, packages/*) and root scripts
├── bun.lock                  the lockfile, committed
├── tsconfig.base.json        shared compiler options
├── .oxlintrc.json            lint rules
├── .oxfmtrc.json             format options
├── sgconfig.yml              ast-grep config
├── rules/                    ast-grep rules for Effect patterns
├── rule-tests/               ast-grep rule tests
├── .claude/settings.json     Stop hook: format, then lint
├── flake.nix                 dev shell: Bun, Bend 2, ast-grep, Playwright browsers
├── flake.lock
├── .env.example              the variables local dev needs
├── apps/
│   ├── web/                  the browser client
│   │   ├── index.html
│   │   ├── vite.config.ts
│   │   ├── public/sounds/    Kenney CC0 files
│   │   └── src/
│   │       ├── main.tsx
│   │       ├── tokens.css    design tokens from Phase 0
│   │       ├── app/          routes and screens: landing, lobby, setup, match, result, history, settings
│   │       ├── ui/           shared components: Button, PlayerCard, TimerRing, Dialog, Toast
│   │       ├── net/          lobby and room sockets, decoding, reconnect, seq check
│   │       ├── match/        the match store: server view, local path, animation queue
│   │       ├── audio/        Web Audio setup, ZzFX sounds, sound map
│   │       └── settings/     theme, stone style, volume, saved in localStorage
│   └── worker/               the Cloudflare Worker and its Durable Objects
│       ├── migrations/       D1 migrations: 0001_init.sql and later
│       ├── src/
│       │   ├── index.ts      Worker entry: routes to auth, api and sockets
│       │   ├── http/         auth.ts, history.ts, socket.ts
│       │   ├── objects/      user.ts, matchmaker.ts, room.ts
│       │   ├── services/     Db, History, RoomStorage, Sockets, Alarm, OAuthConfig
│       │   └── domain/       errors and the Effect wrapper around the engine
│       └── test/             service fakes and handler checks, run by bun test
├── packages/
│   ├── engine/               the rules, pure functions
│   │   ├── src/              board.ts, setup.ts, turns.ts, dam.ts, outcome.ts, index.ts
│   │   └── test/             examples from the rules sheet, run by bun test
│   ├── protocol/             messages and shared types as Effect Schema
│   │   └── src/              ids.ts, setup.ts, client.ts, server.ts, index.ts
│   └── renderer/             the board renderer, no framework
│       └── src/              renderer.ts, shared/, canvas2d/, webgl2/, webgpu/
├── verification/             Bend 2 model of the rules and the proofs of its laws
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
  web["apps/web<br/>react, effect"]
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

| Part of the design                                                 | Folder                                         |
| ------------------------------------------------------------------ | ---------------------------------------------- |
| Board, `legalTurns`, `applyTurn`, `claimDam`, `outcome`            | `packages/engine/src`                          |
| `ClientMsg`, `ServerMsg`, `RulesConfig`, IDs                       | `packages/protocol/src`                        |
| Sign-in and sessions                                               | `apps/worker/src/http/auth.ts`                 |
| Socket checks and forwarding                                       | `apps/worker/src/http/socket.ts`               |
| History API                                                        | `apps/worker/src/http/history.ts`              |
| User object                                                        | `apps/worker/src/objects/user.ts`              |
| Matchmaker object                                                  | `apps/worker/src/objects/matchmaker.ts`        |
| Room object                                                        | `apps/worker/src/objects/room.ts`              |
| Services from [the system reference](system-reference.md#services) | `apps/worker/src/services`                     |
| D1 tables                                                          | `apps/worker/migrations`                       |
| Match store and hints                                              | `apps/web/src/match`                           |
| Renderer interface and backends                                    | `packages/renderer/src`                        |
| Sounds                                                             | `apps/web/src/audio`, `apps/web/public/sounds` |
| Design tokens                                                      | `apps/web/src/tokens.css`                      |

## Use Effect for the backend and keep the engine plain

The whole backend uses Effect 4. The Worker routes, the three Durable Objects, D1 access, the alarm and every service run as Effect programs. Alchemy's Effect-native Workers and Durable Objects host them: each object builds its services once, from its Durable Object state, and returns its handlers as Effects.

The rules engine is the one exception. It stays plain TypeScript for three reasons:

- The client calls `legalTurns` on every tap to show hints, and a later bot calls it thousands of times for each move. Plain functions over plain data are the fastest and simplest fit.
- The engine has no I/O, no services and no failures other than rule errors. Rule errors come back as `Result` values. Effect's error channel and services would add nothing there.
- Plain functions over plain data are the easiest code to model and prove in Bend 2.

The Room wraps the engine in a thin Effect layer, `apps/worker/src/domain/engine.ts`. This layer turns each `Result` into an Effect with a tagged error, so the rest of the backend sees one style.

If you prefer the engine in Effect too, change it before Phase 1 ends. Later, every caller depends on its shape.

The engine may also end up written in Bend 2 instead of TypeScript. See [Proofs with Bend 2](#proofs-with-bend-2). The reasons above still hold for that case: the engine stays free of Effect, and the Room wraps it the same way.

## Use React for the screens and keep the board framework-free

The board does not need a UI framework. `packages/renderer` draws it on a canvas with its own code, and the renderer never imports a framework. Only the screens around the board need a framework question answered: the lobby, setup, result, history and settings screens, plus the player cards, timer ring, dialogs and toasts on the match screen.

These screens have real UI work: focus handling in dialogs, toasts, lists with empty states, forms for settings and custom rules, and press and hover states that follow the Phase 0 interaction rules. The options:

| Option                                     | For                                                                                                                                       | Against                                                                                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| React                                      | You use it every day. `@effect/atom-react` connects Effect atoms to it. Most accessible component and toast libraries target React first. | The largest runtime of the options, at about 55 KB gzipped for React and React DOM.                                                                                           |
| No framework (web components or plain DOM) | Fits the goal of learning browser APIs. The smallest bundle.                                                                              | You write your own rendering, state updates and focus handling for seven screens. That is time away from the renderer and the backend, which are the parts you want to learn. |
| Vue                                        | You know it from Nuxt. `@effect/atom-vue` exists.                                                                                         | Not your daily stack, and fewer libraries for the polish work.                                                                                                                |
| Solid                                      | Small and fast. `@effect/atom-solid` exists.                                                                                              | A new framework to learn, which is not on this project's learning path.                                                                                                       |

Recommended: React. It costs the least time on the parts of the app that are not the learning goal. The board, the renderers, Web Audio and the other browser APIs stay plain code in any case, so React does not take away any of the browser API work.

The app does not need a full framework such as Next.js or Remix. It is a single-page app that the Worker serves as static files, and it has seven routes. A small router on the History API in `apps/web/src/app/router.ts` is enough. Swap in TanStack Router if the routes grow.

## Use Bun for installs and scripts, and Nix for the dev shell

Bun is the package manager, the workspace tool and the script runner. Production code never runs on Bun: the Worker and the Durable Objects run on workerd, and the client runs in the browser. So Bun's runtime differences from Node.js cannot reach players, and the repo needs no Node.js at all.

| Task                                    | Runs on                                |
| --------------------------------------- | -------------------------------------- |
| `bun install`, workspaces, the lockfile | Bun                                    |
| Root scripts such as `bun run dev`      | Bun                                    |
| `alchemy dev` and `alchemy deploy`      | Bun                                    |
| Vite dev server and build               | Bun                                    |
| `bun test`                              | Bun                                    |
| Bend 2 proof checks                     | The `bend` CLI, which runs on Bun      |
| Playwright                              | Bun                                    |
| oxlint, oxfmt, ast-grep                 | Native binaries, no JavaScript runtime |
| The Worker and the objects              | workerd                                |

`flake.nix` gives every machine the same tools: Bun, Bend 2, ast-grep and the Playwright browsers, from one pinned nixpkgs revision. `nix develop` opens the shell. With direnv, the shell opens when you enter the folder. CI uses the same flake, so CI and your machine run the same versions.

The Playwright browsers come from nixpkgs, and the shell sets `PLAYWRIGHT_BROWSERS_PATH` to them. The `@playwright/test` version in `package.json` must match the browser build in nixpkgs. When you update one, update the other in the same commit.

Machines without Nix can install Bun and Bend 2 by hand, at the versions in `package.json` and `flake.nix`. The flake covers Apple silicon Macs, x86_64 Linux and aarch64 Linux.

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

There are two ways to connect the proofs to the engine that players run:

| Option                                | How it works                                                                                               | For                                                                                            | Against                                                                                                                           |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A model next to the TypeScript engine | `verification/` holds a Bend 2 model of the rules with the proofs. `packages/engine` stays TypeScript.     | The engine stays plain TypeScript, which the client, the Room and a later bot import directly. | The model and the TypeScript can drift apart. Every engine change needs the same change in the model.                             |
| The engine written in Bend 2          | `packages/engine` is Bend 2 source, compiled to JavaScript with TypeScript types for the rest of the repo. | The proofs cover the code that players run. Nothing can drift.                                 | Bend 2 is new: its errors are terse, and it has no debugger. The generated JavaScript must be fast enough for hints on every tap. |

This choice is [an open question](system-design.md#open-questions). Make it before the engine grows past the board and the basic moves, because moving the engine to the other option later means a rewrite.

### Handler checks with `bun test`

The design swaps each service for an in-memory fake in tests (see [Tests swap the services, not the graph](system-design.md#tests-swap-the-services-not-the-graph)). `bun test` runs these checks with no extra dependency, since it is built into Bun. Time-based checks use Effect's `TestClock`, not the test runner's timers.

### End-to-end tests with Playwright

Playwright opens two browser contexts, signs in two players with the dev sign-in, and plays matches through `alchemy dev`. These tests are the only check on the real Cloudflare bindings: socket forwarding, Durable Object storage, alarms and D1.

## Lint and format with oxc

oxlint checks the code, and oxfmt formats it. Both are native binaries from the oxc project, so they finish in milliseconds and need no JavaScript runtime.

- oxlint runs its TypeScript, React and import plugins, with the correctness rules set to error. Its plugins and categories are in `.oxlintrc.json`.
- oxfmt formats TypeScript, TSX, JSON, CSS and Markdown, with tabs for indentation. Its options are in `.oxfmtrc.json`.
- The ast-grep rules check Effect patterns that oxlint has no rules for, such as error handling inside an `Effect.gen` body.

oxfmt is still in beta. Pin its exact version, and update it on purpose. A new version can change the format of existing code, so run it on the whole repo in its own commit after an upgrade.

## Effect modules in use

Effect 4 keeps some modules under an unstable import path that may change in minor releases. Import paths can differ between versions, so follow the paths in the pinned version's docs.

| Need                         | Effect module                                |
| ---------------------------- | -------------------------------------------- |
| Services, layers, errors     | `Effect`, `Layer`, `Context`, `Data`         |
| Message and storage decoding | `Schema`                                     |
| Worker HTTP routes           | The HTTP server modules                      |
| D1 queries                   | `@effect/sql-d1` with the SQL modules        |
| Room SQLite queries          | `@effect/sql-sqlite-do` with the SQL modules |
| Client state                 | Atoms, with `@effect/atom-react`             |
| Client sockets               | The socket modules                           |
| Handler checks               | `TestClock` and in-memory service layers     |

## Versions to pin

Set these in the root `package.json` when Phase 1 starts, then change them only on purpose:

- `packageManager`: the exact Bun version, such as `bun@1.x.y`
- `bend`: the exact Bend 2 version, set by the pinned commit of the `bend` input in `flake.nix` (2.0.40 now)
- `flake.lock`: the nixpkgs revision that provides Bun and the other tools
- `effect` and every `@effect/*` package: one exact version
- `alchemy` and `@alchemy.run/cloudflare`: one exact version
- `compatibility_date` for the Worker, set in `alchemy.run.ts`
