import Base
import ./board.bend as B
import ./model.bend as M

law addSuccR:
  for a: Nat
  for b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}

def addSuccR(a, b):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %addSuccR(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

# what a stone kept or dropped does to a count
def keepN(drop: Bool, c: Bool, n: Nat) -> Nat:
  match drop:
    case True{}:
      n
    case False{}:
      M.countStep(c, n)

law keepStep:
  for drop: Bool
  for c: Bool
  for +nr: Nat
  for +nt: Nat
  for +k: Nat
  for e: {Nat.add(nr, k) == nt : Nat}
  exs k2: Nat
  {Nat.add(keepN(drop, c, nr), k2) == M.countStep(c, nt) : Nat}

def keepStep(drop, c, nr, nt, k, e):
  match drop c:
    case True{} True{}:
      (1n+k, %e : {Nat.add(nr, 1n+k) == 1n+_ : Nat}
        addSuccR(nr, k))
    case True{} False{}:
      (k, e)
    case False{} True{}:
      (k, %e : {1n+Nat.add(nr, k) == 1n+_ : Nat}
        {==})
    case False{} False{}:
      (k, e)

law keepCount:
  for d: Bool
  for +sel: U32
  for s: M.Stone
  for r: List<&2, M.Stone>
  {keepN(d, M.counts(sel, M.ownerOf(s)), M.countW(sel, r)) == M.countW(sel, M.keepStone(d, s, r)) : Nat}

def keepCount(d, sel, s, r):
  match d:
    case True{}:
      {==}
    case False{}:
      match s:
        case M.Stone{at, owner, king}:
          {==}

# the count the lemma keepStep gives, for the real count of a list with a stone kept or dropped
law keepFix:
  for d: Bool
  for +sel: U32
  for s: M.Stone
  for r: List<&2, M.Stone>
  for +x: Nat
  for k: Nat where {Nat.add(keepN(d, M.counts(sel, M.ownerOf(s)), M.countW(sel, r)), k) == x : Nat}
  exs k2: Nat
  {Nat.add(M.countW(sel, M.keepStone(d, s, r)), k2) == x : Nat}

def keepFix(d, sel, s, r, x, k):
  (k, e) = k
  (k, %keepCount(d, sel, s, r) : {Nat.add(_, k) == x : Nat}
    e)

law consStep:
  for +sel: U32
  for +ps: List<&2, U32>
  for +at: U32
  for +owner: U32
  for +king: Bool
  for +t: List<&2, M.Stone>
  for k: Nat where {Nat.add(M.countW(sel, M.removeAll(ps, t)), k) == M.countW(sel, t) : Nat}
  exs k2: Nat
  {Nat.add(M.countW(sel, M.removeAll(ps, M.Stone{at, owner, king} <> t)), k2) == M.countW(sel, M.Stone{at, owner, king} <> t) : Nat}

def consStep(sel, ps, at, owner, king, t, k):
  (k, e) = k
  keepFix(B.has(ps, at, False{}), sel, M.Stone{at, owner, king}, M.removeAll(ps, t), M.countStep(M.counts(sel, owner), M.countW(sel, t)), keepStep(B.has(ps, at, False{}), M.counts(sel, owner), M.countW(sel, M.removeAll(ps, t)), M.countW(sel, t), k, e))

# removing stones never raises the count of any seat, or of all
law removeAllNeverUp:
  for +sel: U32
  for +ps: List<&2, U32>
  for +xs: List<&2, M.Stone>
  exs k: Nat
  {Nat.add(M.countW(sel, M.removeAll(ps, xs)), k) == M.countW(sel, xs) : Nat}

def removeAllNeverUp(sel, ps, xs):
  match xs:
    case Nil{}:
      (0n, {==})
    case Con{M.Stone{+at, +owner, +king}, +t}:
      consStep(sel, ps, at, owner, king, t, removeAllNeverUp(sel, ps, t))

law relocStep:
  for b: Bool
  for +sel: U32
  for +dst: U32
  for +at: U32
  for +owner: U32
  for +k: Bool
  for +king: Bool
  for r: List<&2, M.Stone>
  for rest: List<&2, M.Stone>
  for ih: {M.countW(sel, r) == M.countW(sel, rest) : Nat}
  {M.countW(sel, Bool.pick(M.Stone, b, M.Stone{dst, owner, king}, M.Stone{at, owner, k}) <> r) == M.countStep(M.counts(sel, owner), M.countW(sel, rest)) : Nat}

def relocStep(b, sel, dst, at, owner, k, king, r, rest, ih):
  match b:
    case True{}:
      %ih : {M.countStep(M.counts(sel, owner), M.countW(sel, r)) == M.countStep(M.counts(sel, owner), _) : Nat}
      {==}
    case False{}:
      %ih : {M.countStep(M.counts(sel, owner), M.countW(sel, r)) == M.countStep(M.counts(sel, owner), _) : Nat}
      {==}

# moving a stone, or crowning it, keeps every count
law relocateKeepsCount:
  for +sel: U32
  for +src: U32
  for +dst: U32
  for +king: Bool
  for +xs: List<&2, M.Stone>
  {M.countW(sel, M.relocate(xs, src, dst, king)) == M.countW(sel, xs) : Nat}

def relocateKeepsCount(sel, src, dst, king, xs):
  match xs:
    case Nil{}:
      {==}
    case Con{M.Stone{+at, +owner, +k}, +rest}:
      relocStep(U32.is_eq(at, src), sel, dst, at, owner, k, king, M.relocate(rest, src, dst, king), rest, relocateKeepsCount(sel, src, dst, king, rest))

law addZero:
  for +a: Nat
  {Nat.add(a, 0n) == a : Nat}

def addZero(a):
  match a:
    case 0n:
      {==}
    case 1n+p:
      %addZero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

# the same stones: no count changes
law sameCount:
  for +sel: U32
  for xs: List<&2, M.Stone>
  exs k: Nat
  {Nat.add(M.countW(sel, xs), k) == M.countW(sel, xs) : Nat}

def sameCount(sel, xs):
  (0n, addZero(M.countW(sel, xs)))

law relocFix:
  for +sel: U32
  for +src: U32
  for +dst: U32
  for +king: Bool
  for +xs: List<&2, M.Stone>
  for +n: Nat
  for k: Nat where {Nat.add(M.countW(sel, xs), k) == n : Nat}
  exs k2: Nat
  {Nat.add(M.countW(sel, M.relocate(xs, src, dst, king)), k2) == n : Nat}

def relocFix(sel, src, dst, king, xs, n, k):
  (k, e) = k
  (k, %Equal.sym(Nat, M.countW(sel, M.relocate(xs, src, dst, king)), M.countW(sel, xs), relocateKeepsCount(sel, src, dst, king, xs)) : {Nat.add(_, k) == n : Nat}
    e)

law newStonesUp:
  for +sel: U32
  for +s: M.State
  for +c: M.Cand
  exs k: Nat
  {Nat.add(M.countW(sel, M.newStones(s, c)), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def newStonesUp(sel, s, c):
  relocFix(sel, M.srcOf(c), M.dstOf(c), Bool.or(M.wasKing(s, c), M.promotedOf(s, c)), M.removeAll(M.capturedOf(c), M.stonesOf(s)), M.countW(sel, M.stonesOf(s)), removeAllNeverUp(sel, M.capturedOf(c), M.stonesOf(s)))

# a turn that is found: the stones after it
law foundNeverUp:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +c: M.Cand
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.outcomeStones(M.play(ls, s, c))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def foundNeverUp(ls, s, c, sel):
  match s:
    case M.State{+r, +turn, +stones, +dam}:
      newStonesUp(sel, M.State{r, turn, stones, dam}, c)

law foundOrNot:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +t: M.Turn
  for m: Maybe<&2, M.Cand>
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfter(s, M.applyFound(ls, s, t, m))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def foundOrNot(ls, s, t, m, sel):
  match m:
    case None{}:
      sameCount(sel, M.stonesOf(s))
    case Some{+c}:
      foundNeverUp(ls, s, c, sel)

# the claim, one check at a time: a refused claim changes nothing, an accepted one removes stones
law claimOkUp:
  for ok: Bool
  for +s: M.State
  for +ps: List<&2, U32>
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfterClaim(s, M.claimOk(ok, s, ps))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def claimOkUp(ok, s, ps, sel):
  match ok:
    case False{}:
      sameCount(sel, M.stonesOf(s))
    case True{}:
      match s:
        case M.State{r, turn, stones, dam}:
          removeAllNeverUp(sel, ps, stones)

law claimCountUp:
  for bad: Bool
  for +s: M.State
  for +ps: List<&2, U32>
  for +against: U32
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfterClaim(s, M.claimCount(bad, s, ps, against))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def claimCountUp(bad, s, ps, against, sel):
  match bad:
    case True{}:
      sameCount(sel, M.stonesOf(s))
    case False{}:
      claimOkUp(M.allOpp(ps, M.stonesOf(s), against), s, ps, sel)

law claimSeatUp:
  for bad: Bool
  for +s: M.State
  for +ps: List<&2, U32>
  for +against: U32
  for +count: U32
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfterClaim(s, M.claimSeat(bad, s, ps, against, count))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def claimSeatUp(bad, s, ps, against, count, sel):
  match bad:
    case True{}:
      sameCount(sel, M.stonesOf(s))
    case False{}:
      claimCountUp(Bool.or(M.hasDup(ps), U32.is_ne(U32.from_nat(List.length(&2, U32, ps)), count)), s, ps, against, sel)

law claimPendingUp:
  for dam: Maybe<&2, M.Dam>
  for +s: M.State
  for +seat: U32
  for +ps: List<&2, U32>
  for +sel: U32
  exs k: Nat
  {Nat.add(M.countW(sel, M.stonesAfterClaim(s, M.claimPending(dam, s, seat, ps))), k) == M.countW(sel, M.stonesOf(s)) : Nat}

def claimPendingUp(dam, s, seat, ps, sel):
  match dam:
    case None{}:
      sameCount(sel, M.stonesOf(s))
    case Some{M.Dam{+against, count}}:
      claimSeatUp(Bool.or(U32.is_ne(seat, M.turnOfState(s)), U32.is_eq(against, seat)), s, ps, against, count, sel)

# equal points are equal to U32.is_eq: the one fact about U32 the proofs need
law wordCmpRefl:
  for n: Nat
  for +w: Word(n)
  {Word.cmp(n, w, w) == EQ{} : Cmp}

def wordCmpRefl(n, w):
  match n:
    case 0n:
      {==}
    case 1n+p:
      match w:
        case WCon{b, t}:
          match b:
            case True{}:
              %Equal.sym(Cmp, Word.cmp(p, t, t), EQ{}, wordCmpRefl(p, t)) : {Word.cmp.fin(True{}, True{}, _) == EQ{} : Cmp}
              {==}
            case False{}:
              %Equal.sym(Cmp, Word.cmp(p, t, t), EQ{}, wordCmpRefl(p, t)) : {Word.cmp.fin(False{}, False{}, _) == EQ{} : Cmp}
              {==}

law u32Refl:
  for x: U32
  {U32.is_eq(x, x) == True{} : Bool}

def u32Refl(x):
  match x:
    case U32{w}:
      %Equal.sym(Cmp, Word.cmp(32n, w, w), EQ{}, wordCmpRefl(32n, w)) : {Cmp.is_eq(_) == True{} : Bool}
      {==}

law eqPathRefl:
  for +p: List<&2, U32>
  {M.eqPath(p, p) == True{} : Bool}

def eqPathRefl(p):
  match p:
    case Nil{}:
      {==}
    case Con{+h, +t}:
      %Equal.sym(Bool, U32.is_eq(h, h), True{}, u32Refl(h)) : {Bool.and(_, M.eqPath(t, t)) == True{} : Bool}
      eqPathRefl(t)

law eqTurnRefl:
  for t: M.Turn
  {M.eqTurn(t, t) == True{} : Bool}

def eqTurnRefl(t):
  match t:
    case M.Turn{+seat, +path}:
      %Equal.sym(Bool, U32.is_eq(seat, seat), True{}, u32Refl(seat)) : {Bool.and(_, M.eqPath(path, path)) == True{} : Bool}
      eqPathRefl(path)

law pickSome:
  for b: Bool
  for x: M.Cand
  for m: Maybe<&2, M.Cand>
  for ih: {M.isFound(m) == True{} : Bool}
  {M.isFound(Bool.pick(Maybe<&2, M.Cand>, b, Some{x}, m)) == True{} : Bool}

def pickSome(b, x, m, ih):
  match b:
    case True{}:
      {==}
    case False{}:
      ih

# the search finds a turn that is in the list: before it, at it, or after it
law findHit:
  for +t: M.Turn
  for +c: M.Cand
  for e: {M.eqTurn(t, M.turnOf(c)) == True{} : Bool}
  for pre: List<&2, M.Cand>
  for +post: List<&2, M.Cand>
  {M.isFound(M.findCand(List.append(&2, M.Cand, pre, c <> post), t)) == True{} : Bool}

def findHit(t, c, e, pre, post):
  match pre:
    case Nil{}:
      %Equal.sym(Bool, M.eqTurn(t, M.turnOf(c)), True{}, e) : {M.isFound(Bool.pick(Maybe<&2, M.Cand>, _, Some{c}, M.findCand(post, t))) == True{} : Bool}
      {==}
    case Con{+h, +rest}:
      pickSome(M.eqTurn(t, M.turnOf(h)), h, M.findCand(List.append(&2, M.Cand, rest, c <> post), t), findHit(t, c, e, rest, post))

law legalIsFound:
  for +ls: List<&2, List<&2, U32>>
  for +s: M.State
  for +t: M.Turn
  for m: Maybe<&2, M.Cand>
  {M.isLegal(M.applyFound(ls, s, t, m)) == M.isFound(m) : Bool}

def legalIsFound(ls, s, t, m):
  match m:
    case None{}:
      {==}
    case Some{c}:
      {==}
