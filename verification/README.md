# Bend 2 proofs

A Bend 2 model of the rules, next to the TypeScript engine in `packages/engine`, with a proof for each law in [Laws to prove](../docs/architecture/system-reference.md#laws-to-prove). See [the decision](../docs/decisions/engine-and-proofs.md).

| File             | What it is                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `board.bend`     | The 37 points, the 20 lines, the 10-stone cut of them, `neighbours`, `links` (a neighbour and the point beyond it) and the counts          |
| `model.bend`     | The model of `legalTurns`, `applyTurn` and `claimDam`: captures, multi-jumps, kings, DAM, every rule option, and the reasons for a refusal |
| `LAWS.bend`      | The laws, stated by hand                                                                                                                   |
| `LEMMAS.bend`    | Lemmas the proofs use, each a law with its own proof: counts, `removeAll`, `relocate`, the search, equality of points                      |
| `PROOF.bend`     | A proof for each law. `bend PROOF.bend` is the gate.                                                                                       |
| `conformance.ts` | Runs the TypeScript engine and the compiled model side by side, and asserts laws 3, 5 and 6 on the engine                                  |
| `mutants/`       | One-bug patches of the model, and `run.sh`, which shows the gate still rejects each one and scans for shortcuts                            |
| `model.d.ts`     | Types for the compiled model, so `tsc` passes before it is built                                                                           |
| `moves.bend`     | The spike model of single steps. Superseded by `model.bend`, kept for `spike/bench.ts`.                                                    |
| `spike/bench.ts` | Calls the compiled spike model from TypeScript and times `legalSteps`                                                                      |

Run these from the repo root, inside `nix develop`:

```sh
bun run verify                           # the proofs, then the model against the engine (about 20 s)
bend verification/PROOF.bend             # only the proofs: prints ALL PROOFS CHECK, or the failing law
bend verification/PROOF.bend --verdict   # the same, rechecked by the small proven kernel (what verify runs)
```

`bun run verify` runs four steps and stops at the first one that fails:

1. `bend verification/PROOF.bend --verdict` checks every law about the model.
2. `bend verification/model.bend -o verification/build/model.mjs` compiles the model to JavaScript. `build/` is git-ignored, so a clean checkout builds it.
3. `bun verification/conformance.ts` plays the engine and the model side by side. It is not a `*.test.ts` file, so `bun test` does not run it.
4. `sh verification/mutants/run.sh` applies each mutant patch to a temp copy and checks that the gate fails at the `Location:` in its `EXPECT`. It also checks that no proof file uses `@unsafe`, a hole or a foreign import, and that `LAWS.bend` and `PROOF.bend` have the same number of laws and proofs.

The [verify-engine-rules skill](../.claude/skills/verify-engine-rules/SKILL.md) has the coverage record, the sync commit and the triage of failures.

## What each law rests on

| Law                                                 | How it is checked                                                                                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 and 2: both boards                                | Proven by evaluation in Bend (the boards are finite). The model's lines and `links` agree with the engine's `board(16)` and `board(10)` for every point: conformance.                                                                |
| 3: stone counts never go up                         | Proven for the model by induction on the stone list, for all states, turns and claims, for each seat and for both together. Asserted on the engine for every turn and claim that conformance tries.                                  |
| 4: `applyTurn` accepts every turn from `legalTurns` | Proven for the model by induction on the candidate list: a turn that is a candidate is found, and a found turn is accepted. That the candidates are the rules' legal turns is not proven: conformance compares them with the engine. |
| 5: `applyTurn` does not change its input            | True by construction in Bend, a pure language. The proof is `{==}`. Asserted on the engine, by comparing the state before and after, for every call conformance makes.                                                               |
| 6: the same state and turn give the same result     | The same: true by construction in Bend, and asserted on the engine by calling it twice.                                                                                                                                              |

The proofs are about the model, and the model is code of its own. Conformance is what ties the model to the engine: on seeded playouts and random positions, for both boards and seven rule configs, it compares the legal turns, the state, the captured points, the flags, each refusal reason and each DAM claim. A change to the engine that the model does not follow fails step 3.

Not modelled, so conformance cannot cover them: `quietMoves`, `positions` (the repeat counts), `ply`, and `outcome`. Conformance does check that applying a turn leaves the engine's input unchanged for all of these.
