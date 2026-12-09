import Base
import ./LAWS.bend as Laws
import ./LEMMAS.bend as L
import ./model.bend as M
import ./REMATCH-LEMMAS.bend as RL
import ./rematch.bend as R

# ---- laws 1 and 2: by evaluation ----

def Laws.pointCount():
  {==}

def Laws.pairCount():
  {==}

def Laws.eightNeighbours():
  {==}

def Laws.neighboursMutual():
  {==}

def Laws.degreeProfile():
  {==}

def Laws.pointCount10():
  {==}

def Laws.pairCount10():
  {==}

def Laws.linkPairs16():
  {==}

def Laws.linkPairs10():
  {==}

# ---- law 3: by induction ----
# A turn is found in the candidates, or refused. A refused turn changes nothing.
# A found turn removes the captured stones (removeAll, proven in LEMMAS.bend to
# lower no count) and moves one stone (relocate, proven to keep every count).
# A claim only removes stones, so the same lemma covers it.

def Laws.turnNeverRaisesCount(ls, s, t, sel):
  L.foundOrNot(ls, s, t, M.findCand(M.candidates(ls, s), t), sel)

def Laws.claimNeverRaisesCount(s, seat, ps, sel):
  L.claimPendingUp(M.damOfState(s), s, seat, ps, sel)

# ---- law 4: by induction over the candidates ----
# applyTurn searches the candidates for the turn (findCand). A turn that is a
# candidate is found (findHit, by induction on the candidates before it, using
# that every turn equals itself: eqTurnRefl), and a found turn is accepted.
# This does not prove that the candidates are the right ones: that is what the
# conformance check against the engine is for.

def Laws.appliesEveryLegalTurn(ls, s, pre, c, post, e):
  %Equal.sym(List<&2, M.Cand>, M.candidates(ls, s), List.append(&2, M.Cand, pre, c <> post), e) : {M.isLegal(M.applyFound(ls, s, M.turnOf(c), M.findCand(_, M.turnOf(c)))) == True{} : Bool}
  Equal.trans(Bool, M.isLegal(M.applyFound(ls, s, M.turnOf(c), M.findCand(List.append(&2, M.Cand, pre, c <> post), M.turnOf(c)))), M.isFound(M.findCand(List.append(&2, M.Cand, pre, c <> post), M.turnOf(c))), True{}, L.legalIsFound(ls, s, M.turnOf(c), M.findCand(List.append(&2, M.Cand, pre, c <> post), M.turnOf(c))), L.findHit(M.turnOf(c), c, L.eqTurnRefl(M.turnOf(c)), pre, post))

# ---- laws 5 and 6: by construction ----

def Laws.inputUnchanged(ls, s, t):
  {==}

def Laws.sameResult(ls, s, t):
  {==}

# ---- the rematch window: by induction on the events ----
# RL.invRun: after any list of events the world is in the invariant (by induction, one step lemma for each event).
# RL.lawRun: in the invariant, the premise implies the conclusion. The two meet here.

def Laws.rematchOnWhenCaughtUp(evs, open):
  RL.mpImp(Bool.and(R.windowOpen(R.run(evs)), R.caughtUp(R.run(evs))), R.deadlineAndOn(R.run(evs)), open, RL.lawRun(evs))
