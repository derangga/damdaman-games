import Base
import ./board.bend as B

# The model of packages/engine: legalTurns, applyTurn and claimDam, with every rule option.
# Points are 10*y + x. Seat A is 0 and moves toward larger y, seat B is 1. 255 is "no point".
# The lines come in as an argument, so one model serves both boards: B.lines() or B.lines10().
#
# Not modelled: quietMoves, positions, ply and outcome. They are counters and draw checks
# next to the rules, not part of what a turn may do, so no law needs them.

type Stone is Data:
  Stone{at: U32, owner: U32, king: Bool}

# king: 0 none, 1 oddSteps, 2 flying. promo: 0 apex, 1 farRow. mode: 16 or 10.
type Rules is Data:
  Rules{mode: U32, backward: Bool, mustCapture: Bool, damPenalty: U32, mustCont: Bool, king: U32, promo: U32}

type Dam is Data:
  Dam{against: U32, count: U32}

type State is Data:
  State{rules: Rules, turn: U32, stones: List<&2, Stone>, dam: Maybe<&2, Dam>}

type Turn is Data:
  Turn{seat: U32, path: List<&2, U32>}

# one legal turn: the turn and the points it jumped, in order
type Cand is Data:
  Cand{turn: Turn, captured: List<&2, U32>}

type Outcome is Data:
  Outcome{state: State, captured: List<&2, U32>, promoted: Bool, missed: Bool}

type Applied is Data:
  Illegal{reason: U32}
  Legal{out: Outcome}

type DamRes is Data:
  DamBad{reason: U32}
  DamOk{state: State}

# ---- small helpers ----

def isNil(-A: Data, xs: List<&2, A>) -> Bool:
  match xs:
    case Nil{}:
      True{}
    case Con{h, t}:
      False{}

def notNil(-A: Data, xs: List<&2, A>) -> Bool:
  Bool.not(isNil(A, xs))

# the row y of a point 10*y + x
def row(+p: U32) -> U32:
  (Bool.to_u32(U32.is_ge(p, 10)) + Bool.to_u32(U32.is_ge(p, 20)) + Bool.to_u32(U32.is_ge(p, 30)) + Bool.to_u32(U32.is_ge(p, 40)) + Bool.to_u32(U32.is_ge(p, 50)) + Bool.to_u32(U32.is_ge(p, 60)) + Bool.to_u32(U32.is_ge(p, 70)) + Bool.to_u32(U32.is_ge(p, 80)) : U32)

def other(+seat: U32) -> U32:
  (1 - seat : U32)

def last(xs: List<&2, U32>, +acc: U32) -> U32:
  match xs:
    case Nil{}:
      acc
    case Con{h, t}:
      last(t, h)

def eqPath(xs: List<&2, U32>, ys: List<&2, U32>) -> Bool:
  match xs ys:
    case Nil{} Nil{}:
      True{}
    case Con{a, as} Con{b, bs}:
      Bool.and(U32.is_eq(a, b), eqPath(as, bs))
    case _ _:
      False{}

def eqTurn(a: Turn, b: Turn) -> Bool:
  match a b:
    case Turn{s, p} Turn{t, q}:
      Bool.and(U32.is_eq(s, t), eqPath(p, q))

def turnOf(c: Cand) -> Turn:
  match c:
    case Cand{t, captured}:
      t

def candIf(ok: Bool, +turn: U32, +from: U32, +to: U32, rest: List<&2, Cand>) -> List<&2, Cand>:
  match ok:
    case True{}:
      Cand{Turn{turn, [from, to]}, Nil{}} <> rest
    case False{}:
      rest

# ---- the stones ----

# 0 for an empty point, else 1 + the owner
def occ(stones: List<&2, Stone>, +p: U32, +acc: U32) -> U32:
  match stones:
    case Nil{}:
      acc
    case Con{Stone{at, owner, king}, rest}:
      occ(rest, p, Bool.pick(U32, U32.is_eq(at, p), (owner + 1 : U32), acc))

def kingAt(stones: List<&2, Stone>, +p: U32, +acc: Bool) -> Bool:
  match stones:
    case Nil{}:
      acc
    case Con{Stone{at, owner, king}, rest}:
      kingAt(rest, p, Bool.pick(Bool, U32.is_eq(at, p), king, acc))

# occ, but `from` and the points in `taken` count as empty
def occX(+stones: List<&2, Stone>, +from: U32, +taken: List<&2, U32>, +p: U32) -> U32:
  Bool.pick(U32, Bool.or(U32.is_eq(p, from), B.has(taken, p, False{})), 0, occ(stones, p, 0))

# a counted stone adds 1
def countStep(counted: Bool, n: Nat) -> Nat:
  match counted:
    case True{}:
      1n+n
    case False{}:
      n

# a stone counts for the seat `sel`, and for every seat when sel is 2 or more
def counts(+sel: U32, +owner: U32) -> Bool:
  Bool.or(U32.is_ge(sel, 2), U32.is_eq(sel, owner))

def countW(+sel: U32, stones: List<&2, Stone>) -> Nat:
  match stones:
    case Nil{}:
      0n
    case Con{Stone{at, owner, king}, rest}:
      countStep(counts(sel, owner), countW(sel, rest))

def stoneAt(s: Stone) -> U32:
  match s:
    case Stone{at, owner, king}:
      at

def ownerOf(s: Stone) -> U32:
  match s:
    case Stone{at, owner, king}:
      owner

def keepStone(drop: Bool, s: Stone, rest: List<&2, Stone>) -> List<&2, Stone>:
  match drop:
    case True{}:
      rest
    case False{}:
      s <> rest

# the stones that are not on one of the points ps
def removeAll(+ps: List<&2, U32>, stones: List<&2, Stone>) -> List<&2, Stone>:
  match stones:
    case Nil{}:
      Nil{}
    case Con{+s, rest}:
      keepStone(B.has(ps, stoneAt(s), False{}), s, removeAll(ps, rest))

# the stone on src moves to dst, and is a king when `king`
def relocate(stones: List<&2, Stone>, +src: U32, +dst: U32, +king: Bool) -> List<&2, Stone>:
  match stones:
    case Nil{}:
      Nil{}
    case Con{Stone{+at, +owner, +k}, rest}:
      Bool.pick(Stone, U32.is_eq(at, src), Stone{dst, owner, king}, Stone{at, owner, k}) <> relocate(rest, src, dst, king)

# ---- steps ----

# forward or sideways for this seat
def forward(+turn: U32, +src: U32, +dst: U32) -> Bool:
  Bool.pick(Bool, U32.is_zero(turn), U32.is_ge(row(dst), row(src)), U32.is_le(row(dst), row(src)))

def backwardOk(r: Rules) -> Bool:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      backward

def stepAllowed(+r: Rules, +turn: U32, +src: U32, +dst: U32) -> Bool:
  Bool.or(backwardOk(r), forward(turn, src, dst))

def stepsFrom(lk: List<&2, B.Link>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, +from: U32, +acc: List<&2, Cand>) -> List<&2, Cand>:
  match lk:
    case Nil{}:
      acc
    case Con{B.Link{+to, beyond}, rest}:
      stepsFrom(rest, r, stones, turn, from, candIf(Bool.and(U32.is_zero(occ(stones, to, 0)), stepAllowed(r, turn, from, to)), turn, from, to, acc))

# ---- king slides ----

# the points of a ray after `at`, nearest first, along the line from prev through at
def ray(fuel: Nat, +ls: List<&2, List<&2, U32>>, +prev: U32, +at: U32) -> List<&2, U32>:
  match fuel:
    case 0n:
      Nil{}
    case 1n+p:
      Bool.pick(List<&2, U32>, U32.is_eq(at, 255), Nil{}, at <> ray(p, ls, at, B.beyondOf(ls, prev, at)))

def slideAllowed(+kingMode: U32, +count: U32) -> Bool:
  Bool.or(U32.is_eq(kingMode, 2), U32.is_eq((count % 2 : U32), 1))

# slide over the free points of the ray, stopping at the first stone
def slides(pts: List<&2, U32>, +stones: List<&2, Stone>, +kingMode: U32, +turn: U32, +from: U32, +count: U32, +acc: List<&2, Cand>) -> List<&2, Cand>:
  match pts:
    case Nil{}:
      acc
    case Con{+h, t}:
      Bool.pick(List<&2, Cand>, U32.is_zero(occ(stones, h, 0)), slides(t, stones, kingMode, turn, from, (count + 1 : U32), candIf(slideAllowed(kingMode, count), turn, from, h, acc)), acc)

def kingMode(r: Rules) -> U32:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      king

def kingFrom(lk: List<&2, B.Link>, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, +from: U32, +acc: List<&2, Cand>) -> List<&2, Cand>:
  match lk:
    case Nil{}:
      acc
    case Con{B.Link{+to, beyond}, rest}:
      kingFrom(rest, ls, r, stones, turn, from, slides(ray(9n, ls, from, to), stones, kingMode(r), turn, from, 1, acc))

# ---- captures ----

type Ctx is Data:
  Ctx{ls: List<&2, List<&2, U32>>, stones: List<&2, Stone>, turn: U32, from: U32, mustCont: Bool}

# a jump path being built: the points so far (newest first) and the points jumped (newest first)
type Part is Data:
  Part{path: List<&2, U32>, captured: List<&2, U32>}

type Step is Data:
  Step{kids: List<&2, Part>, out: List<&2, Cand>}

def canJump(+stones: List<&2, Stone>, +from: U32, +taken: List<&2, U32>, +enemy: U32, +to: U32, +beyond: U32) -> Bool:
  Bool.and(U32.is_ne(beyond, 255), Bool.and(U32.is_eq(occX(stones, from, taken, to), enemy), U32.is_zero(occX(stones, from, taken, beyond))))

# the jumps from the links of a point: neighbour to jump over, point to land on
def jumpsOf(lk: List<&2, B.Link>, +stones: List<&2, Stone>, +from: U32, +taken: List<&2, U32>, +enemy: U32, acc: List<&2, B.Link>) -> List<&2, B.Link>:
  match lk:
    case Nil{}:
      acc
    case Con{B.Link{+to, +beyond}, rest}:
      jumpsOf(rest, stones, from, taken, enemy, B.linkIf(canJump(stones, from, taken, enemy, to, beyond), to, beyond, acc))

# enemy is the occ code of the opponent: 1 + (1 - turn)
def jumpsAt(+ls: List<&2, List<&2, U32>>, +stones: List<&2, Stone>, +turn: U32, +from: U32, +at: U32, +taken: List<&2, U32>) -> List<&2, B.Link>:
  jumpsOf(B.links(ls, at, Nil{}), stones, from, taken, (2 - turn : U32), Nil{})

def addKids(js: List<&2, B.Link>, +path: List<&2, U32>, +captured: List<&2, U32>, kids: List<&2, Part>) -> List<&2, Part>:
  match js:
    case Nil{}:
      kids
    case Con{B.Link{to, beyond}, rest}:
      addKids(rest, path, captured, Part{beyond <> path, to <> captured} <> kids)

def emit(ok: Bool, +turn: U32, path: List<&2, U32>, captured: List<&2, U32>, out: List<&2, Cand>) -> List<&2, Cand>:
  match ok:
    case True{}:
      Cand{Turn{turn, List.reverse(&2, U32, path)}, List.reverse(&2, U32, captured)} <> out
    case False{}:
      out

def expandWith(+js: List<&2, B.Link>, +mustCont: Bool, +turn: U32, +path: List<&2, U32>, +captured: List<&2, U32>, st: Step) -> Step:
  match st:
    case Step{kids, out}:
      Step{addKids(js, path, captured, kids), emit(Bool.and(notNil(U32, captured), Bool.or(isNil(B.Link, js), Bool.not(mustCont))), turn, path, captured, out)}

def expandPart(+ctx: Ctx, part: Part, st: Step) -> Step:
  match ctx:
    case Ctx{+ls, +stones, +turn, +from, +mustCont}:
      match part:
        case Part{+path, +captured}:
          expandWith(jumpsAt(ls, stones, turn, from, B.head(path), captured), mustCont, turn, path, captured, st)

def expandAll(+ctx: Ctx, frontier: List<&2, Part>, st: Step) -> Step:
  match frontier:
    case Nil{}:
      st
    case Con{part, rest}:
      expandAll(ctx, rest, expandPart(ctx, part, st))

# one level of the search per unit of fuel. A turn captures at most 16 stones, so 20 is enough.
def levels(fuel: Nat, +ctx: Ctx, st: Step) -> List<&2, Cand>:
  match fuel:
    case 0n:
      match st:
        case Step{kids, out}:
          out
    case 1n+p:
      match st:
        case Step{kids, out}:
          levels(p, ctx, expandAll(ctx, kids, Step{Nil{}, out}))

def capturePaths(+ls: List<&2, List<&2, U32>>, +stones: List<&2, Stone>, +turn: U32, +from: U32, +mustCont: Bool) -> List<&2, Cand>:
  levels(20n, Ctx{ls, stones, turn, from, mustCont}, Step{[Part{[from], Nil{}}], Nil{}})

def mustContOf(r: Rules) -> Bool:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      mustCont

# ---- the candidates ----

def capturesIf(mine: Bool, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, +at: U32, acc: List<&2, Cand>) -> List<&2, Cand>:
  match mine:
    case True{}:
      List.append(&2, Cand, capturePaths(ls, stones, turn, at, mustContOf(r)), acc)
    case False{}:
      acc

def capturesAll(each: List<&2, Stone>, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, acc: List<&2, Cand>) -> List<&2, Cand>:
  match each:
    case Nil{}:
      acc
    case Con{Stone{+at, +owner, king}, rest}:
      capturesAll(rest, ls, r, stones, turn, capturesIf(U32.is_eq(owner, turn), ls, r, stones, turn, at, acc))

def plainIf(king: Bool, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, +at: U32, acc: List<&2, Cand>) -> List<&2, Cand>:
  match king:
    case True{}:
      kingFrom(B.links(ls, at, Nil{}), ls, r, stones, turn, at, acc)
    case False{}:
      stepsFrom(B.links(ls, at, Nil{}), r, stones, turn, at, acc)

def plainMine(mine: Bool, king: Bool, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, +at: U32, acc: List<&2, Cand>) -> List<&2, Cand>:
  match mine:
    case True{}:
      plainIf(king, ls, r, stones, turn, at, acc)
    case False{}:
      acc

def plainAll(each: List<&2, Stone>, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, acc: List<&2, Cand>) -> List<&2, Cand>:
  match each:
    case Nil{}:
      acc
    case Con{Stone{+at, +owner, king}, rest}:
      plainAll(rest, ls, r, stones, turn, plainMine(U32.is_eq(owner, turn), king, ls, r, stones, turn, at, acc))

def mustCaptureOf(r: Rules) -> Bool:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      mustCapture

# with mustCapture and a capture to make, only the captures are legal
def choose(+mustCapture: Bool, +caps: List<&2, Cand>, plain: List<&2, Cand>) -> List<&2, Cand>:
  Bool.pick(List<&2, Cand>, Bool.and(mustCapture, notNil(Cand, caps)), caps, List.append(&2, Cand, caps, plain))

def candidates(+ls: List<&2, List<&2, U32>>, s: State) -> List<&2, Cand>:
  match s:
    case State{+r, +turn, +stones, dam}:
      choose(mustCaptureOf(r), capturesAll(stones, ls, r, stones, turn, Nil{}), plainAll(stones, ls, r, stones, turn, Nil{}))

def hasCapture(+ls: List<&2, List<&2, U32>>, s: State) -> Bool:
  match s:
    case State{+r, +turn, +stones, dam}:
      notNil(Cand, capturesAll(stones, ls, r, stones, turn, Nil{}))

def turnsOf(cs: List<&2, Cand>) -> List<&2, Turn>:
  match cs:
    case Nil{}:
      Nil{}
    case Con{c, rest}:
      turnOf(c) <> turnsOf(rest)

def legalTurns(+ls: List<&2, List<&2, U32>>, s: State) -> List<&2, Turn>:
  turnsOf(candidates(ls, s))

# ---- playing a turn ----

# the far point of a seat's opponent: the apex, or any point of the back row
def promoOf(r: Rules) -> U32:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      promo

def modeOf(r: Rules) -> U32:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      mode

def backRow(+mode: U32, +turn: U32) -> U32:
  Bool.pick(U32, U32.is_zero(turn), Bool.pick(U32, U32.is_eq(mode, 16), 8, 6), Bool.pick(U32, U32.is_eq(mode, 16), 0, 2))

def isTarget(+r: Rules, +turn: U32, +p: U32) -> Bool:
  Bool.pick(Bool, U32.is_zero(promoOf(r)), U32.is_eq(p, Bool.pick(U32, U32.is_zero(turn), 82, 2)), U32.is_eq(row(p), backRow(modeOf(r), turn)))

# A moves toward larger y, so its far row is the largest y of the board
def damPenaltyOf(r: Rules) -> U32:
  match r:
    case Rules{mode, backward, mustCapture, damPenalty, mustCont, king, promo}:
      damPenalty

def damOn(+r: Rules) -> Bool:
  Bool.and(U32.is_ne(damPenaltyOf(r), 0), Bool.not(mustCaptureOf(r)))

def minU(+a: U32, +b: U32) -> U32:
  Bool.pick(U32, U32.is_le(a, b), a, b)

def damFor(on: Bool, +turn: U32, +penalty: U32, +left: U32) -> Maybe<&2, Dam>:
  match on:
    case True{}:
      Some{Dam{turn, minU(penalty, left)}}
    case False{}:
      None{}

def capturedOf(c: Cand) -> List<&2, U32>:
  match c:
    case Cand{t, captured}:
      captured

def finish(+s: State, +c: Cand, +stones: List<&2, Stone>, +promoted: Bool, +missed: Bool) -> Outcome:
  match s:
    case State{+r, +turn, old, dam}:
      Outcome{State{r, other(turn), stones, damFor(Bool.and(missed, damOn(r)), turn, damPenaltyOf(r), U32.from_nat(countW(turn, stones)))}, capturedOf(c), promoted, missed}

# a missed capture: none taken though one was possible, or a jump stopped with the stone able to jump on
def pathOf(c: Cand) -> List<&2, U32>:
  match c:
    case Cand{Turn{seat, path}, captured}:
      path

def stoppedEarly(+ls: List<&2, List<&2, U32>>, +s: State, +c: Cand) -> Bool:
  match s:
    case State{r, +turn, +stones, dam}:
      notNil(B.Link, jumpsAt(ls, stones, turn, B.head(pathOf(c)), last(pathOf(c), 255), capturedOf(c)))

def stonesOf(s: State) -> List<&2, Stone>:
  match s:
    case State{r, turn, stones, dam}:
      stones

def missedOf(+ls: List<&2, List<&2, U32>>, +s: State, +c: Cand) -> Bool:
  Bool.pick(Bool, isNil(U32, capturedOf(c)), hasCapture(ls, s), stoppedEarly(ls, s, c))

def srcOf(c: Cand) -> U32:
  B.head(pathOf(c))

def dstOf(c: Cand) -> U32:
  last(pathOf(c), 255)

def wasKing(s: State, c: Cand) -> Bool:
  kingAt(stonesOf(s), srcOf(c), False{})

def promotedOf(+s: State, +c: Cand) -> Bool:
  match s:
    case State{+r, +turn, stones, dam}:
      Bool.and(U32.is_ne(kingMode(r), 0), Bool.and(Bool.not(wasKing(s, c)), isTarget(r, turn, dstOf(c))))

# the stones after the turn: the captured ones are gone and the stone has moved, and is a king if it was or has just been crowned
def newStones(+s: State, +c: Cand) -> List<&2, Stone>:
  relocate(removeAll(capturedOf(c), stonesOf(s)), srcOf(c), dstOf(c), Bool.or(wasKing(s, c), promotedOf(s, c)))

def play(+ls: List<&2, List<&2, U32>>, +s: State, +c: Cand) -> Outcome:
  finish(s, c, newStones(s, c), promotedOf(s, c), missedOf(ls, s, c))

# ---- applyTurn ----

def turnOfState(s: State) -> U32:
  match s:
    case State{r, turn, stones, dam}:
      turn

def rulesOf(s: State) -> Rules:
  match s:
    case State{r, turn, stones, dam}:
      r

def second(xs: List<&2, U32>) -> U32:
  B.head2(xs)

def tailOf(xs: List<&2, U32>) -> List<&2, U32>:
  match xs:
    case Nil{}:
      Nil{}
    case Con{h, t}:
      t

def hasLink(lk: List<&2, B.Link>, +p: U32) -> Bool:
  match lk:
    case Nil{}:
      False{}
    case Con{B.Link{to, beyond}, rest}:
      Bool.or(U32.is_eq(to, p), hasLink(rest, p))

# 1 + the place of p in the points, or 0 when it is not there
def placeIn(pts: List<&2, U32>, +p: U32, +n: U32) -> U32:
  match pts:
    case Nil{}:
      0
    case Con{h, t}:
      Bool.pick(U32, U32.is_eq(h, p), (n + 1 : U32), placeIn(t, p, (n + 1 : U32)))

# the first n points are all empty
def clearTo(pts: List<&2, U32>, +stones: List<&2, Stone>, +n: U32) -> Bool:
  match pts:
    case Nil{}:
      True{}
    case Con{h, t}:
      Bool.or(U32.is_zero(n), Bool.and(U32.is_zero(occ(stones, h, 0)), clearTo(t, stones, (n - 1 : U32))))

# a king slide along a ray that is clear up to `first`: must_capture (3) when the count is allowed, king_step_count (6) when not.
# 255 when the path is not such a slide.
def kingHit(+place: U32, pts: List<&2, U32>, other: U32, r: Rules, stones: List<&2, Stone>) -> U32:
  Bool.pick(U32, Bool.and(U32.is_ne(place, 0), clearTo(pts, stones, place)), Bool.pick(U32, slideAllowed(kingMode(r), place), 3, 6), other)

def kingCode(lk: List<&2, B.Link>, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +from: U32, +first: U32) -> U32:
  match lk:
    case Nil{}:
      255
    case Con{B.Link{+to, beyond}, rest}:
      kingHit(placeIn(ray(9n, ls, from, to), first, 0), ray(9n, ls, from, to), kingCode(rest, ls, r, stones, from, first), r, stones)

def findJumped(js: List<&2, B.Link>, +landing: U32) -> U32:
  match js:
    case Nil{}:
      255
    case Con{B.Link{to, beyond}, rest}:
      Bool.pick(U32, U32.is_eq(beyond, landing), to, findJumped(rest, landing))

# follow the path jump by jump: bad_path (2) at the first hop that is no jump, else must_continue_jump (4)
def walk(rest: List<&2, U32>, +ls: List<&2, List<&2, U32>>, +stones: List<&2, Stone>, +turn: U32, +from: U32, +at: U32, +taken: List<&2, U32>) -> U32:
  match rest:
    case Nil{}:
      4
    case Con{+to, tl}:
      Bool.pick(U32, U32.is_eq(findJumped(jumpsAt(ls, stones, turn, from, at, taken), to), 255), 2, walk(tl, ls, stones, turn, from, to, findJumped(jumpsAt(ls, stones, turn, from, at, taken), to) <> taken))

def whyLinked(linked: Bool, +ls: List<&2, List<&2, U32>>, +r: Rules, +stones: List<&2, Stone>, +turn: U32, +path: List<&2, U32>) -> U32:
  match linked:
    case True{}:
      Bool.pick(U32, Bool.or(Nat.is_ne(List.length(&2, U32, path), 2n), U32.is_ne(occ(stones, second(path), 0), 0)), 2, Bool.pick(U32, Bool.not(stepAllowed(r, turn, B.head(path), second(path))), 5, 3))
    case False{}:
      walk(tailOf(path), ls, stones, turn, B.head(path), B.head(path), Nil{})

def whyStep(+ls: List<&2, List<&2, U32>>, +s: State, +path: List<&2, U32>) -> U32:
  match s:
    case State{+r, +turn, +stones, dam}:
      whyLinked(hasLink(B.links(ls, B.head(path), Nil{}), second(path)), ls, r, stones, turn, path)

def whyKing(+code: U32, +ls: List<&2, List<&2, U32>>, +s: State, +path: List<&2, U32>) -> U32:
  Bool.pick(U32, U32.is_ne(code, 255), code, whyStep(ls, s, path))

# the engine's order: not_your_turn (0), bad_path for fewer than 2 points (2), not_your_stone (1), then the path checks
def whyOwn(bad: Bool, +ls: List<&2, List<&2, U32>>, +s: State, +path: List<&2, U32>) -> U32:
  match bad:
    case True{}:
      1
    case False{}:
      whyKing(Bool.pick(U32, Bool.and(kingAt(stonesOf(s), B.head(path), False{}), Nat.is_eq(List.length(&2, U32, path), 2n)), kingCode(B.links(ls, B.head(path), Nil{}), ls, rulesOf(s), stonesOf(s), B.head(path), second(path)), 255), ls, s, path)

def whyLen(short: Bool, +ls: List<&2, List<&2, U32>>, +s: State, +path: List<&2, U32>) -> U32:
  match short:
    case True{}:
      2
    case False{}:
      whyOwn(U32.is_ne(occ(stonesOf(s), B.head(path), 0), (turnOfState(s) + 1 : U32)), ls, s, path)

def whySeat(bad: Bool, +ls: List<&2, List<&2, U32>>, +s: State, +path: List<&2, U32>) -> U32:
  match bad:
    case True{}:
      0
    case False{}:
      whyLen(Nat.is_lt(List.length(&2, U32, path), 2n), ls, s, path)

def whyIllegal(+ls: List<&2, List<&2, U32>>, +s: State, t: Turn) -> U32:
  match t:
    case Turn{seat, path}:
      whySeat(U32.is_ne(seat, turnOfState(s)), ls, s, path)

def findCand(cs: List<&2, Cand>, +t: Turn) -> Maybe<&2, Cand>:
  match cs:
    case Nil{}:
      None{}
    case Con{+c, rest}:
      Bool.pick(Maybe<&2, Cand>, eqTurn(t, turnOf(c)), Some{c}, findCand(rest, t))

def applyFound(+ls: List<&2, List<&2, U32>>, +s: State, +t: Turn, m: Maybe<&2, Cand>) -> Applied:
  match m:
    case None{}:
      Illegal{whyIllegal(ls, s, t)}
    case Some{c}:
      Legal{play(ls, s, c)}

def applyTurn(+ls: List<&2, List<&2, U32>>, +s: State, +t: Turn) -> Applied:
  applyFound(ls, s, t, findCand(candidates(ls, s), t))

# ---- claimDam ----

def hasDup(ps: List<&2, U32>) -> Bool:
  match ps:
    case Nil{}:
      False{}
    case Con{p, +rest}:
      Bool.or(B.has(rest, p, False{}), hasDup(rest))

def allOpp(ps: List<&2, U32>, +stones: List<&2, Stone>, +against: U32) -> Bool:
  match ps:
    case Nil{}:
      True{}
    case Con{p, rest}:
      Bool.and(U32.is_eq(occ(stones, p, 0), (against + 1 : U32)), allOpp(rest, stones, against))

def claimOk(ok: Bool, +s: State, +ps: List<&2, U32>) -> DamRes:
  match ok:
    case False{}:
      DamBad{2}
    case True{}:
      match s:
        case State{r, turn, stones, dam}:
          DamOk{State{r, turn, removeAll(ps, stones), None{}}}

def claimCount(bad: Bool, +s: State, +ps: List<&2, U32>, +against: U32) -> DamRes:
  match bad:
    case True{}:
      DamBad{1}
    case False{}:
      claimOk(allOpp(ps, stonesOf(s), against), s, ps)

def claimSeat(bad: Bool, +s: State, +ps: List<&2, U32>, +against: U32, +count: U32) -> DamRes:
  match bad:
    case True{}:
      DamBad{0}
    case False{}:
      claimCount(Bool.or(hasDup(ps), U32.is_ne(U32.from_nat(List.length(&2, U32, ps)), count)), s, ps, against)

def damOfState(s: State) -> Maybe<&2, Dam>:
  match s:
    case State{r, turn, stones, dam}:
      dam

def claimPending(dam: Maybe<&2, Dam>, +s: State, +seat: U32, +ps: List<&2, U32>) -> DamRes:
  match dam:
    case None{}:
      DamBad{0}
    case Some{Dam{+against, count}}:
      claimSeat(Bool.or(U32.is_ne(seat, turnOfState(s)), U32.is_eq(against, seat)), s, ps, against, count)

def claimDam(+s: State, +seat: U32, +ps: List<&2, U32>) -> DamRes:
  claimPending(damOfState(s), s, seat, ps)

# ---- views for the laws ----

def isFound(m: Maybe<&2, Cand>) -> Bool:
  match m:
    case None{}:
      False{}
    case Some{c}:
      True{}

def isLegal(a: Applied) -> Bool:
  match a:
    case Illegal{reason}:
      False{}
    case Legal{out}:
      True{}



def outcomeStones(o: Outcome) -> List<&2, Stone>:
  match o:
    case Outcome{state, captured, promoted, missed}:
      stonesOf(state)

# a refused turn leaves the stones as they are
def stonesAfter(s: State, a: Applied) -> List<&2, Stone>:
  match a:
    case Illegal{reason}:
      stonesOf(s)
    case Legal{out}:
      outcomeStones(out)

def stonesAfterClaim(s: State, d: DamRes) -> List<&2, Stone>:
  match d:
    case DamBad{reason}:
      stonesOf(s)
    case DamOk{state}:
      stonesOf(state)

# ---- for the conformance check ----

def lines16() -> List<&2, List<&2, U32>>:
  B.lines()

def lines10() -> List<&2, List<&2, U32>>:
  B.lines10()

def linksOf(+ls: List<&2, List<&2, U32>>, +p: U32) -> List<&2, B.Link>:
  B.links(ls, p, Nil{})
