# Bend 2 proofs

A Bend 2 model of the rules, next to the TypeScript engine in `packages/engine`, with a proof for each law in [Laws to prove](../docs/architecture/system-reference.md#laws-to-prove). See [the decision](../docs/decisions/engine-and-proofs.md).

A second model covers the rematch window of the Room and the web client, with one law of its own. It is described [below](#the-rematch-window).

| File                     | What it is                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `board.bend`             | The 37 points, the 20 lines, the 10-stone cut of them, `neighbours`, `links` (a neighbour and the point beyond it) and the counts          |
| `model.bend`             | The model of `legalTurns`, `applyTurn` and `claimDam`: captures, multi-jumps, kings, DAM, every rule option, and the reasons for a refusal |
| `LAWS.bend`              | The laws, stated by hand: the engine's, and the rematch law at the end                                                                     |
| `LEMMAS.bend`            | Lemmas the proofs use, each a law with its own proof: counts, `removeAll`, `relocate`, the search, equality of points                      |
| `PROOF.bend`             | A proof for each law. `bend PROOF.bend` is the gate.                                                                                       |
| `conformance.ts`         | Runs the TypeScript engine and the compiled model side by side, and asserts laws 3, 5 and 6 on the engine                                  |
| `rematch.bend`           | The model of the rematch window: the Room and one client as step functions over a list of events                                           |
| `REMATCH-LEMMAS.bend`    | The invariant of the rematch window and the lemmas that prove it step by step, for the rematch law in `PROOF.bend`                         |
| `rematch-conformance.ts` | Runs the real Room and the web client on seeded event traces next to the compiled rematch model, and asserts the rematch law on the code   |
| `mutants/`               | One-bug patches of the models, and `run.sh`, which shows the gate still rejects each one and scans for shortcuts                           |
| `model.d.ts`             | Types for the compiled models, so `tsc` passes before it is built                                                                          |
| `moves.bend`             | The spike model of single steps. Superseded by `model.bend`, kept for `spike/bench.ts`.                                                    |
| `spike/bench.ts`         | Calls the compiled spike model from TypeScript and times `legalSteps`                                                                      |

Run these from the repo root, inside `nix develop`:

```sh
bun run verify                           # the proofs, then each model against the code it describes (about 30 s)
bend verification/PROOF.bend             # only the proofs: prints ALL PROOFS CHECK, or the failing law
bend verification/PROOF.bend --verdict   # the same, rechecked by the small proven kernel (what verify runs)
```

`bun run verify` runs these steps and stops at the first one that fails:

1. `bend verification/PROOF.bend --verdict` checks every law about the models, the engine's and the rematch window's.
2. `bend verification/model.bend -o verification/build/model.mjs` compiles the engine model to JavaScript. `build/` is git-ignored, so a clean checkout builds it.
3. `bend verification/rematch.bend -o verification/build/rematch.mjs` compiles the rematch model.
4. `bun verification/conformance.ts` plays the engine and the model side by side. It is not a `*.test.ts` file, so `bun test` does not run it.
5. `bun verification/rematch-conformance.ts` plays the Room and the web client against the rematch model.
6. `sh verification/mutants/run.sh` applies each mutant patch to a temp copy and checks that the gate fails at the `Location:` in its `EXPECT`. It also checks that no proof file uses `@unsafe`, a hole or a foreign import, and that `LAWS.bend` and `PROOF.bend` have the same number of laws and proofs.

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

## The rematch window

[System design](../docs/architecture/system-design.md) says what the Room sends when a match ends and while the rematch window is open. The window has many orderings: the match ends, a message reaches the client or does not, each seat presses, a socket drops and comes back with a snapshot, the deadline passes, the room moves. Issue 88 was one of them: the Room never sent the deadline after `room:ended`, so a client on the result screen never turned Rematch on.

`rematch.bend` models the Room and one client (seat A's) as pure step functions over a list of events. The list is newest first, so a proof can go by induction on it:

| Event        | What it stands for                                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `EEnds`      | `endMatch`: `room:ended`, then `room:rematch_state` with nobody ready and the deadline                                         |
| `ERecv`      | the next message the Room sent reaches the client (`room:ended`, `room:rematch_state`, `room:moved`, `error`, `room:snapshot`) |
| `EPress`     | a seat presses Rematch (`rematch`), and the move to the new room either goes through at once or is stuck (`stuck`)             |
| `EDrop`      | seat A's socket drops: what is on the way is lost, and the client waits for a snapshot                                         |
| `EReconnect` | seat A's socket comes back: a snapshot, and for an `ended` room the state, as `sendSnapshot` does                              |
| `EDeadline`  | the alarm at the end of the window: `closeRoom`, or the move again if both seats are ready                                     |
| `EMoved`     | the alarm that retries a stuck move before the window closes                                                                   |

The law, in `LAWS.bend` and proven in `PROOF.bend`:

> After any list of events: if the window is open and the client has received every message the Room sent, the client holds the deadline and Rematch is on.

| Word                                 | In the model                                                                           |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| the window is open                   | the room is `ended` and the seats have not both pressed (`windowOpen`)                 |
| received every message the Room sent | the socket is up and nothing the Room sent it is still on the way (`caughtUp`)         |
| holds the deadline                   | the client has had a `room:rematch_state`, so `rematchAtom.deadline` is not null       |
| Rematch is on                        | the zone shows the countdown, `open` or `waiting` in `rematchStatus` (`deadlineAndOn`) |

`REMATCH-LEMMAS.bend` proves it in two steps. The invariant `Inv` says what the client holds once it has read everything on the way: no "closed" while the room is open, and, for a client that is up and has caught up, exactly what the Room says. One lemma for each event shows the world stays in it (`invStep`, by induction `invRun`). Then `lawImpHolds` shows the invariant gives the law. Mutant `no-rematch-on-end` drops the `room:rematch_state` that `EEnds` sends. The proof then fails in `invRoom`, at the `EEnds` case, which is the step that the missing message breaks.

`rematch-conformance.ts` ties the model to the code. Each of 1,500 seeded traces builds a Room over the worker tests' fakes and seat A's client from `roomSource`, `connectMatch`, `rematchAtom` and `rematchStatus`, then plays 14 random events on both. After each one it compares the messages the Room sent seat A with the model's, the deadline, ready seats and live socket the client holds, and the zone it shows. It also asserts the law on the code itself, so a Room that stops sending the state fails there with no model involved.

What the model leaves out, so conformance cannot cover it:

- `seq`. The model assumes every message is in step. Conformance fails if the client ever sends `room:sync` (a gap) or ignores a state. The numbers themselves are not compared.
- The deadline's value. A message says only whether the deadline is already over (`over`), and the client's `late` says the deadline has passed. A snapshot that is still on the way when the clock moves skews the client's clock offset, so the traces do not move the clock then.
- Seat B's client. It runs the same code with the seats the other way round. Seat B only presses.
- Seat A pressing at any time. The traces press only when the zone is `open` and the socket is live, as the screen does. The proof allows a press in any status.
- A press that arrives after the deadline but before the alarm. The model closes the window at the deadline.
- Play, draws and the still-there check. A drop of seat A during play is in the model only as the start of a trace.
