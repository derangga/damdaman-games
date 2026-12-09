import Base
import ./board.bend as B
import ./model.bend as M
import ./rematch.bend as R

# The laws of docs/architecture/system-reference.md, "Laws to prove".
# Each is an open claim here and is proven in PROOF.bend. The proofs are about the
# model in model.bend. conformance.ts ties the model to the TypeScript engine.

# ---- laws 1 and 2: the boards ----
# A count is a computation, so each is proven by evaluation: the checker runs the
# board code and compares the result with the number.

law pointCount:
  {List.length(&2, U32, B.points(B.lines(), Nil{})) == 37n : Nat}

# every neighbour pair is counted twice in the sum of degrees
law pairCount:
  {B.degreeSum(B.points(B.lines(), Nil{}), B.lines()) == 152n : Nat}

law eightNeighbours:
  {B.withDegree(B.points(B.lines(), Nil{}), B.lines(), 8n) == 7n : Nat}

# if q is next to p, then p is next to q
law neighboursMutual:
  {B.symmetric(B.points(B.lines(), Nil{}), B.lines()) == True{} : Bool}

# a stricter fingerprint than the three counts: a swapped or misplaced point
# can keep all three counts and still change this list
law degreeProfile:
  {B.profile() == [4n, 18n, 6n, 2n, 0n, 0n, 7n] : List<&2, Nat>}

law pointCount10:
  {List.length(&2, U32, B.points(B.lines10(), Nil{})) == 25n : Nat}

law pairCount10:
  {B.degreeSum(B.points(B.lines10(), Nil{}), B.lines10()) == 112n : Nat}

# The moves use `links` (a neighbour and the point beyond it), not `neighbours`.
# It must give the same pairs: the same sums on both boards.
law linkPairs16:
  {B.linkSum(B.points(B.lines(), Nil{}), B.lines()) == 152n : Nat}

law linkPairs10:
  {B.linkSum(B.points(B.lines10(), Nil{}), B.lines10()) == 112n : Nat}

# ---- law 3: stone counts never go up ----
# sel 0 counts the stones of seat A, 1 those of seat B, 2 or more all of them.

law turnNeverRaisesCount:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +t: M.Turn
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfter(s, M.applyTurn(ls, s, t))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

law claimNeverRaisesCount:
  for +s: M.State
  for +seat: U32
  for +ps: List<&2, U32>
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfterClaim(s, M.claimDam(s, seat, ps))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

# ---- law 4: applyTurn accepts every turn from legalTurns ----
# legalTurns is the turns of candidates, so a legal turn is `turnOf(c)` for a
# candidate c somewhere in the list: pre, c, post.

law appliesEveryLegalTurn:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +pre: List<&2, M.Cand>
  for +c: M.Cand
  for +post: List<&2, M.Cand>
  for e: {M.candidates(ls, s) == List.append(&2, M.Cand, pre, c <> post) : List<&2, M.Cand>}
  {M.isLegal(M.applyTurn(ls, s, M.turnOf(c))) == True{} : Bool}

# ---- laws 5 and 6: no change to the input, the same result twice ----
# Bend is pure: a call cannot change its arguments, and a call gives the same result
# every time. Both hold for every def, so these two laws are true by construction and
# the proofs below are `{==}`. They say nothing about the TypeScript engine.
# conformance.ts asserts both on the engine, for every state it visits.

law inputUnchanged:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +t: M.Turn
  {M.stonesOf(s) == M.stonesOf(s) : List<&2, M.Stone>}

law sameResult:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +t: M.Turn
  {M.applyTurn(ls, s, t) == M.applyTurn(ls, s, t) : M.Applied}

# ---- the rematch window ----
# The Room and one client are step functions over a list of events (rematch.bend), newest event first. The list can hold
# `ended`, a message arriving, a press by either seat, the socket dropping and coming back with a snapshot, the deadline
# passing and the room moving. conformance (rematch-conformance.ts) ties the model to the Room and the client.
#
# After any list of events: if the window is open and the client has received every message the Room sent, the client
# holds the deadline and Rematch is on.
#
# open: the room is `ended` and the seats have not both pressed (once both have, the move is on its way).
# caught up: the socket is up and nothing the Room sent it is still on the way.
# Rematch is on: the zone shows the countdown, as `open` (the button) or `waiting` (this seat pressed).

law rematchOnWhenCaughtUp:
  for +evs: List<&2, R.Ev>
  for open: {Bool.and(R.windowOpen(R.run(evs)), R.caughtUp(R.run(evs))) == True{} : Bool}
  {R.deadlineAndOn(R.run(evs)) == True{} : Bool}
