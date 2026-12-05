# Dam-daman

An online version of the Indonesian board game Dam-daman, on Cloudflare Workers. A Bun monorepo: `apps/web` (React client), `apps/worker` (Worker and Durable Objects, in Effect 4), `packages/engine` (the rules), `packages/protocol` (message schemas), `packages/renderer` (the board).

## Docs are the source of truth

[docs/README.md](docs/README.md) lists every doc. Read the doc an issue points to before you change the behaviour it describes. Rules come from [the rules sheet](docs/game/rules.md). Architecture, storage and folders come from the docs in [docs/architecture](docs/architecture).

When your change alters behaviour a doc describes, update that doc in the same commit. Write docs in plain English: short sentences, active voice, sentence-case headings.

## Work comes from GitHub issues

Each task is an issue in [derangga/damdaman-games](https://github.com/derangga/damdaman-games/issues), in a milestone for its phase and under an epic.

- Start only a task whose blockers are closed.
- The task's "Read first" links are required reading.
- The task is done when every "Done when" box is true. Check each box with the command or test that proves it.
- Close the issue from the commit that finishes it: `Closes #N` in the message.

## Commands

Enter the dev shell with `nix develop` (or direnv). Bun runs everything: installs, scripts and tests. The scripts are in the root `package.json`, and [local development](docs/guides/local-development.md) explains each one. Before each commit, run `bun run typecheck`, `bun run lint`, `bun run format:check`, `bun run test`, and `bun run verify` once it exists.

## Code conventions

- Effect handlers: the `Effect.gen` body is the happy path, and the `.pipe()` after it handles every error the body can raise. Errors are tagged values.
- Decode outside data with `Schema` where it enters: socket messages, provider responses, stored rows. Trust the types inside.
- IDs are branded types from `packages/protocol`.
- `packages/engine` stays free of Effect and I/O, and returns rule errors as `Result` values.
- Before writing a call from one Durable Object to another, save the in-between state first. See [the rule for calls between objects](docs/architecture/system-design.md#write-the-in-between-state-before-you-call-another-object).
- Indent with tabs. oxfmt decides the rest of the formatting.

## Ask first

Ask before a choice that is hard to change later: a new dependency, a new D1 table or column, a change to a message schema, or anything listed in the system design's open questions.

## Git

Commit straight to `main`. Write commit messages in the imperative mood with a short subject line.
