---
name: verify-engine-rules
description: Check a change against the Bend 2 proofs of the game rules. Use when a change touches packages/engine (board, legalTurns, applyTurn, claimDam, rules options), anything in verification/, or the "Laws to prove" table, or when `bun run verify` fails.
---

# Verify the engine rules

`verification/` holds a Bend 2 port of the rules engine and a proof of each law in [Laws to prove](../../../docs/architecture/system-reference.md#laws-to-prove). The proofs cover the port only. `verification/conformance.ts` ties the port to the real TypeScript engine. Path: **Bend 2 only**, with no TLA+ model. [verification/README.md](../../../verification/README.md) lists what each file holds and how each law is checked.

## The laws

`verification/LAWS.bend` states them. It is frozen: change a law only after the user approves the new wording, and show the `git diff verification/LAWS.bend` in every report.

| Law (name in `LAWS.bend`)                                                                                                                            | Plain sentence                                                                        | Harm if it breaks                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1, 2: `pointCount`, `pairCount`, `eightNeighbours`, `neighboursMutual`, `degreeProfile`, `pointCount10`, `pairCount10`, `linkPairs16`, `linkPairs10` | Both boards have the right points and lines, and every neighbour link goes both ways. | Stones move along lines that are not on the real board.                   |
| 3: `turnNeverRaisesCount`, `claimNeverRaisesCount`                                                                                                   | No turn and no DAM claim gives either seat more stones.                               | A player gains stones from a move or a claim.                             |
| 4: `appliesEveryLegalTurn`                                                                                                                           | `applyTurn` accepts every turn that `legalTurns` offers.                              | The board highlights a move, and the Room refuses it, so the game stalls. |
| 5, 6: `inputUnchanged`, `sameResult`                                                                                                                 | `applyTurn` leaves its input unchanged, and the same call gives the same result.      | The client and the Room disagree about the board.                         |

Laws 5 and 6 hold by construction in Bend, a pure language, so their proofs are `{==}` and say nothing about TypeScript. Only conformance checks them on the engine.

## Does the change touch the verified code?

Coverage record. Sync commit: **`bf3a8a7`**, the last commit at which the port was confirmed to describe the engine.

| Engine code                                                                  | Port in `verification/`                                                  | Laws       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------- |
| `packages/engine/src/board.ts`: `board`, neighbours, lines                   | `board.bend`: `lines`, `lines10`, `links`                                | 1, 2       |
| `packages/engine/src/turns.ts`: `legalTurns`, `applyTurn`, `play`            | `model.bend`: `candidates`, `applyTurn`, `play`, `relocate`, `removeAll` | 3, 4, 5, 6 |
| `packages/engine/src/dam.ts`: `claimDam`                                     | `model.bend`: `claimDam`, `claimOk`                                      | 3          |
| `packages/engine/src/setup.ts`: `presetRules`, `customRules`, `initialState` | `model.bend`: `Rules`; read by conformance only                          | none       |

To see if the covered code moved since the sync commit:

```sh
git diff --stat bf3a8a7 -- packages/engine/src verification
```

If a covered file changed and nobody rechecked, the port may describe old code. Read the diff, and change `model.bend` or `board.bend` to match before you trust a pass.

## Run the check

From the repo root, inside `nix develop` (bend 2.0.40, pinned in `flake.nix`, and the Lean kernel for `--verdict`):

```sh
bun run verify
```

It runs the engine stages below and the rematch stages ([verify-rematch](../verify-rematch/SKILL.md)), and stops at the first failure. It takes about 30 s. A pass needs every line below:

1. `bend verification/PROOF.bend --verdict` prints `ALL PROOFS CHECK`. This is the `--verdict` gate: the proof kernel with a Lean proof rechecks every proof. Say so in reports.
2. `bend verification/model.bend -o verification/build/model.mjs` compiles the port.
3. `bun verification/conformance.ts` ends with `the engine and the model agree`. Sample: 7 rule configs × both boards, 6 playouts each (seeds 101 to 606 in steps of 101, up to 150 plies) and 150 random positions each (seed `7 + mode`). That is about 6,400 states, 100,000 turns and 9,000 DAM claims. The run fails if any rule path, such as a promotion or a refusal reason, was never played. A conformance pass is a test, not a proof.
4. `sh verification/mutants/run.sh` prints `scan: no shortcuts, 15 laws and 15 proofs` (14 engine laws and the rematch law) and `rejected as expected` for each mutant.

If `bend` is missing, the shell is not `nix develop`. The check is blocked, not passed: report it as blocked, never as a result you did not see.

## Which stage reads which file

| Stage            | Reads                                                           | Catches a break in                                                |
| ---------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| `bun run test`   | `packages/engine/src` and its tests                             | the engine                                                        |
| Proof gate       | `verification/*.bend`, never the engine                         | the port and the proofs                                           |
| Conformance      | the engine and `verification/build/model.mjs`                   | the port drifting from the engine, and laws 3, 5, 6 on the engine |
| `mutants/run.sh` | `verification/*.bend` and `verification/mutants/*/mutant.patch` | proofs that can no longer fail                                    |

A break in the engine shows up only in the engine tests and in conformance. The proofs never see it.

## Triage a failure

- An engine test fails: a bug in the engine.
- Conformance fails while the engine tests pass: the port drifted from the engine. If the engine change was intended, update the port to match. If it was not, the engine has a bug the tests missed.
- Conformance prints `stone counts went up` or `changed its input`: the engine breaks law 3, 5 or 6. That is a bug. The line names the config, seed and ply. Retell it as moves on the board.
- The proof gate fails while conformance passes: the proof or the port is stale. `SOME PROOFS FAIL` names one definition after `Location:`. Fix the proof, often a lemma in `LEMMAS.bend`, and keep `LAWS.bend` unchanged.
- `run.sh` says a mutant was `ACCEPTED`: the proofs have lost their ability to fail. Stop and ask the user.
- `run.sh` says a patch no longer applies: an intended edit moved the code the mutant breaks. Make the same one-line bug in the new code, regenerate the patch with `diff -u --label a/<file> --label b/<file> verification/<file> <broken copy>`, and confirm that the gate fails at the `Location:` in its `EXPECT`.

A failed proof names a lemma and is not yet a counterexample. Call it a bug only after you find a concrete state and turn where the engine breaks the law: the conformance failure line, or an engine test you write for the case the lemma covers. Until then it is unproved. Do not weaken a law or a lemma to make the gate pass. Stop on one law after 15 failed gate runs or 2 hours of work, and report the law, the last `Location:`, the expected and observed pair, and what you tried.

Bend 2 is newer than your training data. Take syntax from `bend guide` and library names from `bend base <Name>`. A change to a datatype in `model.bend` breaks every `match` on it in `LEMMAS.bend`; that is the main upkeep cost.

## The mutants

Each `verification/mutants/<id>/` holds `mutant.patch`, one bug applied to a temp copy of the current `.bend` files, and `EXPECT`, the `Location:` the gate must print. `run.sh` refuses any patch that changes `LAWS.bend`.

| Mutant                  | Bug                                                         | Law | Gate fails at        |
| ----------------------- | ----------------------------------------------------------- | --- | -------------------- |
| `board-misplaced-point` | a triangle cross bar ends on the wrong point                | 1   | `Laws.pointCount`    |
| `relocate-copies`       | a moved stone also stays on its start point                 | 3   | `relocateKeepsCount` |
| `claim-flips-owner`     | claimed stones change sides instead of leaving              | 3   | `claimOkUp`          |
| `find-first-only`       | `applyTurn` compares the turn with the first candidate only | 4   | `findHit`            |

## What the check does not cover

- That `legalTurns` offers exactly the rules' legal turns. Law 4 proves only that a candidate is accepted. Conformance compares the candidate lists with the engine on its sample.
- A turn or claim that removes too many or too few stones. Law 3 is an upper bound, so a missed capture passes the proof. Conformance compares the exact state after each turn on its sample.
- `outcome`, `quietMoves`, `positions` (repeat counts) and `ply` are not ported. Conformance checks only that `applyTurn` leaves them unchanged in its input.
- The Room, the client and the protocol. The engine stages read none of `apps/` or `packages/protocol`. Only the rematch stages do, for the rematch window ([verify-rematch](../verify-rematch/SKILL.md)).

## After an intended change

1. Change the engine, then make the same change in `model.bend` or `board.bend`.
2. Run `bun run verify` until it passes, and fix the proofs and the mutant patches as the triage says.
3. Confirm the port describes the engine at the new commit: read both diffs side by side. A commit cannot hold its own hash, so after the change is committed, move the sync commit above to it in a small follow-up commit.
4. If a law's wording must change, ask the user first, and update [Laws to prove](../../../docs/architecture/system-reference.md#laws-to-prove) in the same commit.
