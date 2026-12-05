# Phase 1 handover: build the engine and one-screen play

Paste the prompt below into the first Claude Code session for Phase 1.

---

We are starting Phase 1 of Dam-daman: the monorepo, the rules engine with its Bend 2 proofs, and a full match on one screen with the Canvas 2D board. The design is done and lives in `docs/`. The work is planned as GitHub issues in the milestone "Phase 1: engine and one-screen play".

## Read first

- `AGENTS.md`, for how to work in this repo.
- `docs/README.md`, then the system design and the tech stack docs in `docs/architecture/`.
- The three Phase 1 epics: #2 (monorepo and tooling), #3 (rules engine and proofs) and #4 (one-screen play). Each lists its tasks.

## Order of work

1. #12: scaffold the Bun workspace monorepo.
2. #13 (Nix dev shell) and #14 (oxlint, oxfmt and ast-grep), then #15 (CI).
3. #16: the 2-day spike on how the Bend 2 proofs connect to the engine. Stop after the spike and show me the measurements and the recommendation before any engine task starts. The choice decides the engine's language.
4. #17: go through the open questions with me, one at a time.
5. The engine tasks #18 to #23, then the proofs in #24.
6. The one-screen play tasks #25 to #28. #25 and #26 can start once #12 and #18 are done.

## Phase 1 gate

A full game plays to the end on one screen, on a phone and on desktop, and `bun run verify` passes with a proof for every law in the system reference.

## How to work

- Take one issue at a time. Before you start, say which issue and which "Done when" boxes you will prove.
- Use the design-thinking skill before writing Effect code, and the technical-writing skill when you change a doc.
- Show me each finished issue with the commands that prove its "Done when" boxes, then commit with `Closes #N`.
- Ask me before decisions that are hard to change later.
