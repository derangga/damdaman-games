import Base
import ./board.bend as B

# Spike model of single-step moves, with default options: backwardMove is
# false, no kings, no captures, no multi-jumps. Owner 0 is player A at the top
# (moves toward larger y), owner 1 is player B at the bottom.

type Stone is Data:
  Stone{at: U32, owner: U32}

type Step is Data:
  Step{src: U32, dst: U32}

# turn is the owner who moves next
type Game is Data:
  Game{turn: U32, stones: List<&2, Stone>}

# the row y of a point 10*y + x
def row(+p: U32) -> U32:
  (Bool.to_u32(U32.is_ge(p, 10)) + Bool.to_u32(U32.is_ge(p, 20)) + Bool.to_u32(U32.is_ge(p, 30)) + Bool.to_u32(U32.is_ge(p, 40)) + Bool.to_u32(U32.is_ge(p, 50)) + Bool.to_u32(U32.is_ge(p, 60)) + Bool.to_u32(U32.is_ge(p, 70)) + Bool.to_u32(U32.is_ge(p, 80)) : U32)

# forward or sideways for this owner
def forward(+owner: U32, +src: U32, +dst: U32) -> Bool:
  Bool.pick(Bool, U32.is_zero(owner), U32.is_ge(row(dst), row(src)), U32.is_le(row(dst), row(src)))

def occupied(stones: List<&2, Stone>, +p: U32, found: Bool) -> Bool:
  match stones:
    case Nil{}:
      found
    case Con{Stone{at, owner}, rest}:
      occupied(rest, p, Bool.or(found, U32.is_eq(at, p)))

def stepIf(ok: Bool, src: U32, dst: U32, rest: List<&2, Step>) -> List<&2, Step>:
  match ok:
    case True{}:
      Step{src, dst} <> rest
    case False{}:
      rest

def stepsFor(ns: List<&2, U32>, +owner: U32, +src: U32, +stones: List<&2, Stone>, +acc: List<&2, Step>) -> List<&2, Step>:
  match ns:
    case Nil{}:
      acc
    case Con{+n, rest}:
      stepsFor(rest, owner, src, stones, stepIf(Bool.and(forward(owner, src, n), Bool.not(occupied(stones, n, False{}))), src, n, acc))

def stepsIf(mine: Bool, +ls: List<&2, List<&2, U32>>, +at: U32, +owner: U32, +stones: List<&2, Stone>, +acc: List<&2, Step>) -> List<&2, Step>:
  match mine:
    case True{}:
      stepsFor(B.neighbours(ls, at, Nil{}), owner, at, stones, acc)
    case False{}:
      acc

def collect(each: List<&2, Stone>, +turn: U32, +ls: List<&2, List<&2, U32>>, +stones: List<&2, Stone>, +acc: List<&2, Step>) -> List<&2, Step>:
  match each:
    case Nil{}:
      acc
    case Con{Stone{+at, +owner}, rest}:
      collect(rest, turn, ls, stones, stepsIf(U32.is_eq(owner, turn), ls, at, owner, stones, acc))

# every single step the player to move can make
def legalSteps(+ls: List<&2, List<&2, U32>>, g: Game) -> List<&2, Step>:
  match g:
    case Game{+turn, +stones}:
      collect(stones, turn, ls, stones, Nil{})

def slide(+hit: Bool, at: U32, owner: U32, +dst: U32) -> Stone:
  match hit:
    case True{}:
      Stone{dst, owner}
    case False{}:
      Stone{at, owner}

def moveStone(stones: List<&2, Stone>, +src: U32, +dst: U32) -> List<&2, Stone>:
  match stones:
    case Nil{}:
      Nil{}
    case Con{Stone{+at, owner}, rest}:
      slide(U32.is_eq(at, src), at, owner, dst) <> moveStone(rest, src, dst)

def applyStep(g: Game, s: Step) -> Game:
  match g s:
    case Game{turn, stones} Step{src, dst}:
      Game{(1 - turn : U32), moveStone(stones, src, dst)}

def owned(ids: List<&2, U32>, +owner: U32) -> List<&2, Stone>:
  match ids:
    case Nil{}:
      Nil{}
    case Con{at, rest}:
      Stone{at, owner} <> owned(rest, owner)

def startStones() -> List<&2, Stone>:
  List.append(&2, Stone,
    owned([0, 2, 4, 11, 12, 13, 20, 21, 22, 23, 24, 30, 31, 32, 33, 34], 0),
    owned([50, 51, 52, 53, 54, 60, 61, 62, 63, 64, 71, 72, 73, 80, 82, 84], 1))

def board() -> List<&2, List<&2, U32>>:
  B.lines()

# the start position, player A to move
def start() -> Game:
  Game{0, startStones()}

def advance(steps: List<&2, Step>, +g: Game) -> Game:
  match steps:
    case Nil{}:
      g
    case Con{s, rest}:
      applyStep(g, s)

# play n turns, each time the first legal step
def play(n: Nat, +ls: List<&2, List<&2, U32>>, +g: Game) -> Game:
  match n:
    case 0n:
      g
    case 1n+p:
      play(p, ls, advance(legalSteps(ls, g), g))
