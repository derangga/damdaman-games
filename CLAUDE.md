# Dam-daman

An online version of Dam-daman, the traditional Indonesian board game: two players, a queue or a friend invite, on Cloudflare Workers. It is also a learning project for browser graphics, so the board renderer is hand-written with no 3D library.

## Map

| Path                | What it is                                                         |
| ------------------- | ------------------------------------------------------------------ |
| `packages/engine`   | The rules as plain functions. The client and the Room both run it. |
| `packages/protocol` | Message and shared type schemas (Effect Schema)                    |
| `packages/renderer` | The board: WebGPU, WebGL2 and Canvas 2D backends, and a worker     |
| `apps/worker`       | Worker, Durable Objects (User, Matchmaker, Room) and D1, in Effect |
| `apps/web`          | Solid 2 client: screens, match store, sockets, sound               |
| `verification/`     | Bend 2 proofs of the rules and the rematch window                  |
| `e2e/`              | Playwright matches through `alchemy dev`                           |
| `tools/oxlint`      | The project's own lint rules                                       |
| `alchemy.run.ts`    | The Cloudflare stack and local dev                                 |
| `docs/`             | Docs that explain the design. They can lag behind the code.        |

The code is the source of truth. When a doc and the code disagree, the code wins: fix the doc.

## How to work

- Open the dev shell with `nix develop`. Bun runs every install, script and test. The repo has no Node.js.
- Work comes from GitHub issues. Start an issue only when its blockers are closed, read its "Read first" links, and finish when every "Done when" box is proven by a command or test. Close it with `Closes #N` in the commit.
- The Stop hook formats, lints the changed files, runs ast-grep and checks the comment cap in `.comment-cap`. Before you commit, also run `bun run typecheck` and `bun run test`. Run the full `bun run lint` after a change to `oxlint.config.ts` or `tools/oxlint`.
- Run `bun run test:e2e` when a change crosses the client and the Worker. Run `bun run verify` when the `verify-engine-rules` or `verify-rematch` skill says the change needs it.
- When a change alters behaviour a doc describes, update that doc in the same commit.
- Ask me before a choice that is hard to change later: a new dependency, a D1 table or column, a message schema, or an open question in the system design.
- Commit straight to `master`.

## Read before you start

Pick the docs that match your task, then check what they say against the code. [docs/README.md](docs/README.md) lists the rest.

| Doc                                                                 | Read it when you                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| [Rules sheet](docs/game/rules.md)                                   | Touch the engine, the proofs or anything that shows the rules |
| [System design](docs/architecture/system-design.md)                 | Touch a flow, a state machine or error handling               |
| [Database design](docs/architecture/database-design.md)             | Read or write D1 or Durable Object storage                    |
| [Tech stack and project structure](docs/architecture/tech-stack.md) | Add a package, a dependency or a folder                       |
| [System reference](docs/architecture/system-reference.md)           | Need a type, message, timer or service                        |
| [Code conventions](docs/guides/code-conventions.md)                 | Write Effect code, Durable Object code or engine code         |
| [Local development](docs/guides/local-development.md)               | Run, sign in or test locally                                  |
