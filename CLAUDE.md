# Dam-daman

An online version of Dam-daman, the traditional Indonesian board game: two players, a queue or a friend invite, on Cloudflare Workers. It is also a learning project for browser graphics, so the board renderer is hand-written with no 3D library.

## Map

| Path                | What it is                                                           |
| ------------------- | -------------------------------------------------------------------- |
| `packages/engine`   | The rules as plain functions. The client and the Room both run it.   |
| `packages/protocol` | Message and shared type schemas (Effect Schema)                      |
| `packages/renderer` | The board: Canvas 2D now, WebGL2 and WebGPU later                    |
| `apps/worker`       | Worker, Durable Objects (User, Matchmaker, Room) and D1, in Effect 4 |
| `apps/web`          | Solid 2 client: screens, match store, sockets, sound                 |
| `verification/`     | Bend 2 proofs of the rules and the rematch window                    |
| `e2e/`              | Playwright matches through `alchemy dev`                             |
| `alchemy.run.ts`    | The Cloudflare stack and local dev                                   |
| `docs/`             | Design docs, the source of truth for behaviour                       |

Phase 1 creates the code folders. Until issue #12 lands, only `docs/` exists.

## How to work

- Open the dev shell with `nix develop`. Bun runs every install, script and test. The repo has no Node.js.
- Work comes from GitHub issues. Start an issue only when its blockers are closed, read its "Read first" links, and finish when every "Done when" box is proven by a command or test. Close it with `Closes #N` in the commit.
- Prove your change before you commit: `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run test`, and `bun run verify` for engine changes, for changes to the Room's rematch code (`endMatch`, `rematch`, `closeRoom`, `startRematch`, `sendSnapshot`), and for changes to the client's rematch code (`room-socket`, `rematchAtom` in the match store, `match/rematch.ts`). Run `bun run test:e2e` when a change crosses the client and the Worker.
- When a change alters behaviour a doc describes, update that doc in the same commit.
- Ask me before a choice that is hard to change later: a new dependency, a D1 table or column, a message schema, or an open question in the system design.
- Commit straight to `master`.

## Read before you start

Pick the docs that match your task. [docs/README.md](docs/README.md) lists the rest.

| Doc                                                                 | Read it when you                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| [Rules sheet](docs/game/rules.md)                                   | Touch the engine, the proofs or anything that shows the rules |
| [System design](docs/architecture/system-design.md)                 | Touch a flow, a state machine or error handling               |
| [Database design](docs/architecture/database-design.md)             | Read or write D1 or Durable Object storage                    |
| [Tech stack and project structure](docs/architecture/tech-stack.md) | Add a package, a dependency or a folder                       |
| [System reference](docs/architecture/system-reference.md)           | Need a type, message, timer or service                        |
| [Code conventions](docs/guides/code-conventions.md)                 | Write Effect code, Durable Object code or engine code         |
| [Local development](docs/guides/local-development.md)               | Run, sign in or test locally                                  |
