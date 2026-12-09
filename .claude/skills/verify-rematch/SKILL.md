---
name: verify-rematch
description: Check a change against the Bend 2 proof of the rematch window. Use when a change touches the Room's rematch code (endMatch, rematch, closeRoom, startRematch, sendSnapshot in apps/worker/src/domain/room.ts), the client's handling of it (apps/web/src/net/room-socket.ts, rematchAtom in apps/web/src/match/store.ts, apps/web/src/match/rematch.ts), the rematch events in packages/protocol, rematch.bend or REMATCH-LEMMAS.bend, or when `bun run verify` fails in the rematch steps.
---

# Verify the rematch window

`verification/rematch.bend` is a Bend 2 model of the Room and one client during the rematch window, from the end of the match to a rematch or the close of the room. `verification/PROOF.bend` proves one law about it for every list of events. `verification/rematch-conformance.ts` ties the model to the real Room and the real client code. Path: **Bend 2 only**, with no TLA+ model. The engine's rules have their own skill, [verify-engine-rules](../verify-engine-rules/SKILL.md), and `bun run verify` runs both. [verification/README.md](../../../verification/README.md#the-rematch-window) says what each file holds and what the model leaves out.

## The law

`verification/LAWS.bend` states it, at the end of the file. It is frozen: change its wording only after the user approves the new one, and show the `git diff verification/LAWS.bend` in every report.

| Law (name in `LAWS.bend`) | Plain sentence                                                                                                                                            | Harm if it breaks                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `rematchOnWhenCaughtUp`   | After any list of events: if the window is open and the client has received every message the Room sent, the client holds the deadline and Rematch is on. | A player on the result screen sees Rematch off while the Room would accept it (issue 88), or on after it is over. |

"The window is open" is: the room is `ended` and the seats have not both pressed. "Received every message" is: the socket is up and nothing the Room sent it is still on the way. "Rematch is on" is: the zone shows the countdown, `open` or `waiting`.

## Does the change touch the verified code?

Coverage record. Sync commit: **`b2b10e8`**, the last commit at which the model was confirmed to describe the code. When the commit that lands issue 89 exists, move this to it.

| Code                                                                                                                                                   | Model in `verification/`                            | Law                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | ----------------------- |
| `apps/worker/src/domain/room.ts`: `endMatch` (`room:ended`, then `room:rematch_state`)                                                                 | `rematch.bend`: `endOut`                            | `rematchOnWhenCaughtUp` |
| `apps/worker/src/domain/room.ts`: `rematch`, the `room:rematch` press handler, and `startRematch`                                                      | `rematch.bend`: `pressOut`, `pressedK`, `movedOut`  | `rematchOnWhenCaughtUp` |
| `apps/worker/src/domain/room.ts`: `closeRoom` (the state with `ready` empty and the deadline now)                                                      | `rematch.bend`: `closeOut`, `deadlineOut`           | `rematchOnWhenCaughtUp` |
| `apps/worker/src/domain/room.ts`: `sendSnapshot` (the snapshot, `room:moved` after a move, the state)                                                  | `rematch.bend`: `snapsOf`                           | `rematchOnWhenCaughtUp` |
| `apps/web/src/net/room-socket.ts`: the `room:snapshot`, `room:rematch_state`, `room:ended`, `room:moved` and `error` handlers, the wait for a snapshot | `rematch.bend`: `clientStep`, `onState`, `dropped`  | `rematchOnWhenCaughtUp` |
| `apps/web/src/match/store.ts`: `rematchAtom` and its `rematch`, `rematchClosed` and `moved` events                                                     | `rematch.bend`: `Client`, `clientStep`              | `rematchOnWhenCaughtUp` |
| `apps/web/src/match/rematch.ts`: `rematchStatus`                                                                                                       | `rematch.bend`: `kindOf`, `shut`, `kindOf4`, `isOn` | `rematchOnWhenCaughtUp` |

To see if the covered code moved since the sync commit:

```sh
git diff --stat b2b10e8 -- apps/worker/src/domain/room.ts apps/web/src/net/room-socket.ts apps/web/src/match/store.ts apps/web/src/match/rematch.ts verification
```

If a covered file changed and nobody rechecked, the model may describe old code. Read the diff, and change `rematch.bend` to match before you trust a pass.

## Run the check

From the repo root, inside `nix develop` (bend 2.0.40, pinned in `flake.nix`, and the Lean kernel for `--verdict`):

```sh
bun run verify
```

It runs six stages and stops at the first failure. It takes about 30 s. A pass needs every line below:

1. `bend verification/PROOF.bend --verdict` prints `ALL PROOFS CHECK`. This is the `--verdict` gate: the proof kernel with a Lean proof rechecks every proof, the engine's and the rematch law. Say so in reports.
2. `bend verification/model.bend -o verification/build/model.mjs` compiles the engine model.
3. `bend verification/rematch.bend -o verification/build/rematch.mjs` compiles the rematch model.
4. `bun verification/conformance.ts` ends with `the engine and the model agree`. This is the engine's check.
5. `bun verification/rematch-conformance.ts` ends with `the Room, the client and the model agree, and the law holds on the code`. It plays 1,500 seeded traces of 14 events, builds a Room over the worker tests' fakes and a client from `roomSource`, `connectMatch`, `rematchAtom` and `rematchStatus`, and prints the coverage it reached. The run fails if any kind of event, or any zone (`pending`, `open`, `waiting`, `starting`, `closed`), was never reached. A conformance pass is a test, not a proof.
6. `sh verification/mutants/run.sh` prints `scan: no shortcuts, 15 laws and 15 proofs` and `rejected as expected` for each mutant, `no-rematch-on-end` among them.

If `bend` is missing, the shell is not `nix develop`. The check is blocked, not passed: report it as blocked, never as a result you did not see.

## Which stage reads which file

| Stage                    | Reads                                                                              | Catches a break in                                               |
| ------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `bun run test`           | `apps/worker/test`, `apps/web/test`                                                | the Room and the client, one ordering at a time                  |
| Proof gate               | `verification/*.bend`, never `apps/`                                               | the model and the proof                                          |
| `rematch-conformance.ts` | the Room, the client, the worker tests' fakes and `verification/build/rematch.mjs` | the code drifting from the model, and the law on the code itself |
| `mutants/run.sh`         | `verification/*.bend` and `verification/mutants/*/mutant.patch`                    | proofs that can no longer fail                                   |

A break in the Room or the client shows up only in the worker and web tests and in conformance. The proof never sees it. A Room that stops sending the state after `room:ended` fails conformance twice: the messages differ from the model's, and the client holds no deadline with everything read.

## Triage a failure

- A worker or web test fails: a bug in the Room or the client.
- Conformance prints `the Room sent [...], the model says [...]`: the Room sends something the model does not, or the other way round. If the Room change was intended, change `endOut`, `pressOut`, `closeOut` or `snapsOf` in `rematch.bend` to match. If not, the Room has a bug the tests missed.
- Conformance prints `the zone shows ..., the model says ...` or `the client holds ...`: the client reads a message differently from `clientStep`, or `rematchStatus` changed. Same two answers.
- Conformance prints `the window is open and the client has everything the Room sent, but it holds deadline ...`: the law breaks on the code. That is a bug, as issue 88 was. The line names the trace and the event, so replay it as a list of events.
- Conformance prints `a resync the model has no step for`: the client saw a gap in `seq` or a message it could not read. The model assumes none, so the Room or the client has a bug.
- The proof gate fails while conformance passes: the model or the proof is stale. `SOME PROOFS FAIL` names one definition after `Location:`. Fix the proof, often a case in `invRoom` or `invStep` in `REMATCH-LEMMAS.bend`, and keep `LAWS.bend` unchanged.
- `run.sh` says a mutant was `ACCEPTED`: the proofs have lost their ability to fail. Stop and ask the user.
- `run.sh` says a patch no longer applies: an intended edit moved the code the mutant breaks. Make the same one-line bug in the new code, regenerate the patch with `diff -u --label a/<file> --label b/<file> verification/<file> <broken copy>`, and confirm that the gate fails at the `Location:` in its `EXPECT`.

A failed proof names a lemma and is not yet a counterexample. Call it a bug only after you find a list of events where the code breaks the law: the conformance failure line, or a worker test you write for the ordering. Until then it is unproved. Do not weaken the law or a lemma to make the gate pass. Stop on the law after 15 failed gate runs or 2 hours of work, and report the law, the last `Location:`, and what you tried.

Bend 2 is newer than your training data. Take syntax from `bend guide` and library names from `bend base <Name>`. A match must follow the order of the parameters, and cannot scrutinize a computed value: give it its own def. A change to a datatype in `rematch.bend` breaks every `match` on it in `REMATCH-LEMMAS.bend`; that is the main upkeep cost. Do not write a question mark in a `.bend` file, even in a comment: `run.sh` reads it as a hole.

## The mutants

Each `verification/mutants/<id>/` holds `mutant.patch`, one bug applied to a temp copy of the current `.bend` files, and `EXPECT`, the `Location:` the gate must print. `run.sh` refuses any patch that changes `LAWS.bend`.

| Mutant              | Bug                                                                  | Law                     | Gate fails at |
| ------------------- | -------------------------------------------------------------------- | ----------------------- | ------------- |
| `no-rematch-on-end` | `endMatch` sends `room:ended` and no `room:rematch_state` (issue 88) | `rematchOnWhenCaughtUp` | `invRoom`     |

The mutants of the engine are in [verify-engine-rules](../verify-engine-rules/SKILL.md#the-mutants).

## What the check does not cover

- `seq`, the value of the deadline, and clock skew. The model says only that messages come in step, and whether a deadline is over. Conformance fails if the client resyncs or ignores a state, and the traces do not move the clock while a snapshot is on the way.
- Seat B's client. It runs the same code with the seats the other way round.
- A press from seat A that the screen would not offer. The traces press only when the zone is `open` and the socket is live. The proof allows a press at any time.
- A press that arrives after the deadline but before the alarm, and a Room that is evicted and wakes up in the window. The model closes the window at the deadline.
- D1, the User objects and the new room's `init`. The model knows only whether the move went through.
- `closeRoom` from `room:leave` (Back to lobby) before the deadline, and from `startRematch` when the new room's `init` fails with both seats ready. The model and the traces close the room only at the deadline.
- Play, draws and the still-there check.

## After an intended change

1. Change the Room or the client, then make the same change in `rematch.bend`.
2. Run `bun run verify` until it passes, and fix the proofs and the mutant patch as the triage says.
3. Confirm the model describes the code at the new commit: read both diffs side by side. A commit cannot hold its own hash, so after the change is committed, move the sync commit above to it in a small follow-up commit.
4. If the law's wording must change, ask the user first, and update [Laws to prove](../../../docs/architecture/system-reference.md#laws-to-prove) in the same commit.
