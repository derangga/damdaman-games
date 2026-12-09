# Engine and proofs: a Bend 2 model next to the TypeScript engine

Decided in issue #16.

## Choice

`packages/engine` is plain TypeScript. `verification/` holds a Bend 2 model of the rules with the proofs. The two are separate code, so a rule change in the engine needs the same change in the model.

The other option was the engine written in Bend 2 and compiled to JavaScript, so the proofs cover the code players run. It was not chosen.

## What the spike built

- `verification/board.bend`: the 37 points, the 20 lines from [build-research.md](../research/build-research.md#board-geometry), and `neighbours`.
- `verification/LAWS.bend` and `PROOF.bend`: the laws, and a proof for each. `bend verification/PROOF.bend` is the check.
- `verification/moves.bend`: `legalSteps` and `applyStep` for single steps with the default options. Captures, kings and multi-jumps are not modelled, so this is not a measure of a full `legalTurns`.
- `verification/spike/bench.ts`: calls the compiled model from TypeScript.

The laws that hold, all checked by Bend 2 and again by `--verdict`:

- 37 points, 76 neighbour pairs (a degree sum of 152), seven points with 8 neighbours.
- The count of points for each number of neighbours: 4, 18, 6, 2, 0, 0, 7 for 2 to 8.
- If q is next to p, then p is next to q.

These are count laws only, proven by evaluation: each law is `{==}`, which the checker accepts after it runs the board code and gets the same number. The spike did not try the universal laws from the system reference. Issue #24 did, and the next section says what it proved.

The checks do catch typos in the lines:

- Cutting `[11, 12, 13]` to `[11, 12]` keeps 37 points, because 13 is on another line, and fails `pairCount` (152n computed, 150n in the law).
- Changing it to `[11, 12, 14]` adds a point and fails `pointCount` (38n computed, 37n in the law).
- A misplaced point on a column, `[20, 30, 41, 50, 60]` for `[20, 30, 40, 50, 60]`, keeps all three counts and fails only `degreeProfile`. That is why the degree profile law exists.

## What the proofs cover

Issue #24 grew the spike into `verification/model.bend`, a model of the whole of `legalTurns`, `applyTurn` and `claimDam`: captures, multi-jumps, kings (`oddSteps` and `flying`), DAM, every rule option, both boards, and the reason for each refusal. `bun run verify` runs the proofs, builds the model, and runs `verification/conformance.ts`. Issue #89 later added the rematch window model to the same run (see `verification/README.md`). How each law is checked:

| Law                                                         | Checked how                                                                                                                                                                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 and 2: the 16-stone and 10-stone boards                   | Proven by evaluation, as in the spike, now for both boards and for `links` (the neighbours with the point beyond each). Conformance compares the model's `links` with the engine's `neighbours` for every point.                  |
| 3: stone counts never go up, for any turn and any DAM claim | Proven for the model by induction over the stone list: `removeAll` never raises a count and `relocate` keeps it. Holds for any state, for each seat and for both together. Asserted on the engine for every turn and claim tried. |
| 4: `applyTurn` accepts every turn from `legalTurns`         | Proven for the model by induction over the candidate list: a candidate's turn is found by the search, and a found turn is accepted. Not proven: that the candidates are the legal turns of the rules. Conformance compares them.  |
| 5: `applyTurn` does not change its input                    | By construction: Bend is pure. The proof is `{==}`, and says nothing about the engine. Asserted on the engine by comparing every field of the state before and after each call.                                                   |
| 6: the same state and turn give the same result             | The same. Asserted on the engine by calling it twice and comparing.                                                                                                                                                               |

Law 4 holds for every state, not only reachable ones, because the proof never uses reachability. Laws 3 and 4 are about the model. The model and the engine are separate code, so the link is the conformance check: on seeded playouts and random positions, for both boards and seven rule configs, the model and the engine must give the same legal turns, the same state, captured points and flags after a turn, the same refusal reason for turns that are not legal, and the same result for each DAM claim. Making a capture add a stone in `packages/engine/src/turns.ts` fails `bun run verify` in this check. Making the same change in the model fails the proof of law 3.

Not covered: `quietMoves`, `positions`, `ply` and `outcome` are not in the model, so no check compares them with the engine, and the draw rules are not proven. A rule change in the engine needs the same change in the model, or conformance fails.

## Measurements

`legalSteps` on the compiled JavaScript, called from Bun. Each case ran 100 warm-up calls and then 1,000 timed calls.

| Position                                        | Legal steps | Total for 1,000 runs | Median | p95     |
| ----------------------------------------------- | ----------- | -------------------- | ------ | ------- |
| Start                                           | 9           | 12.3 ms              | 9.6 us | 13.3 us |
| After 12 turns of the first legal step          | 8           | 9.2 ms               | 7.8 us | 9.7 us  |
| For comparison: a naive TypeScript check, start | 9           | 2.2 ms               | 1.6 us | 4.0 us  |

Setup: Apple M4, macOS, Bun 1.4.4, Bend 2.0.40, both from `nix develop`. Totals varied by up to about 25 percent between runs. The first call of each run is slower (the largest single call was 0.3 to 0.7 ms).

What these numbers do not say:

- The second position is not a real mid-game. The model has no captures, so no stone leaves the board, and 12 first-legal-step turns only shuffle stones. The count of steps barely changes.
- Multi-jumps are not modelled. A full `legalTurns` searches jump chains, so it costs more than these numbers. How much more is not measured.
- The naive TypeScript is a quick check written for the spike, to confirm that the model gives the same steps. It is not the engine, and it is not a fair speed test.
- Phone Chrome timings were skipped by decision. All timings are from Bun on a laptop.

The model and the TypeScript agreed on the exact set of steps in both positions.

## Reasons

From the options in [the tech stack](../architecture/tech-stack.md#proofs-with-bend-2):

- The engine stays plain TypeScript, which the client, the Room and a later bot import directly. No generated code sits between the rules and their callers, and the engine package can be written, tested and debugged with the normal tools.
- The cost is drift: the model and the engine can disagree. The spike shows how to watch for it. A test can run the same positions through the compiled model and the TypeScript engine and compare the steps, as `bench.ts` does for its two positions. That test is not part of this decision.

What the spike taught, for the rest of the work:

- Checking `PROOF.bend` takes about 3.4 s, and 12 s with `--verdict`. Checking `moves.bend` alone takes under 0.1 s.
- Each proof re-runs the board code, so check time grows with the laws.
- A failed proof prints the two values, the def and the line, such as `expected : 38n, observed : 37n`. Mistakes in the code were clear too, such as a value used twice without `+`.
- Bend 2 takes some learning: a def must come before its use, mutual recursion is refused, there is no `if`, and `match` works only on a parameter. Every branch on a computed value became a small helper def.
- The board and the moves are 262 lines, more than the same logic in TypeScript.
- `bend moves.bend -o model.mjs` takes under 0.1 s and writes a 24 KB ES module that carries Bend's runtime.
- The module exports one object with every def by name. Lists and structures are plain objects such as `{ $: "Con", head, tail }`, and a `Nat` is a number.
- There are no TypeScript types, so a caller needs hand-written ones. Passing the same board and state to many calls was safe.
- A call takes about 10 us for single steps, a few times slower than the naive TypeScript and far under a frame. It says nothing yet about jump search.

If the proofs later turn out to need the real engine code, for example because drift keeps happening, the other option is still open. It would be a rewrite of `packages/engine`, so measure first: write the multi-jump search in the model and time it.
