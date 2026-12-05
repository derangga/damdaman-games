# Bend 2 proofs

A Bend 2 model of the rules, next to the TypeScript engine in `packages/engine`. See [the decision](../docs/decisions/engine-and-proofs.md).

| File             | What it is                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `board.bend`     | The 37 points, the 20 lines, `neighbours`, and the counts computed from them                       |
| `LAWS.bend`      | The laws about the board, stated by hand                                                           |
| `PROOF.bend`     | A proof for each law. `bend PROOF.bend` is the gate.                                               |
| `moves.bend`     | Spike model: `legalSteps` and `applyStep` for single steps. No captures, kings or multi-jumps yet. |
| `spike/bench.ts` | Calls the compiled model from TypeScript and times `legalSteps`                                    |

Run these from the repo root, inside `nix develop`:

```sh
bend verification/PROOF.bend             # prints ALL PROOFS CHECK, or the failing law
bend verification/PROOF.bend --verdict   # the same, rechecked by the small proven kernel
bend verification/moves.bend -o verification/spike/model.mjs   # compile to JavaScript (git ignores it)
bun verification/spike/bench.ts
```
