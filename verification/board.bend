import Base

# Spike model of the 37-point Dam-daman board.
# A point is the number 10*y + x, so 0,0 is 0, 2,8 is 82. The lines are the
# ones in docs/research/build-research.md, "Board geometry".

def lines() -> List<&2, List<&2, U32>>:
  [
    # square rows
    [20, 21, 22, 23, 24],
    [30, 31, 32, 33, 34],
    [40, 41, 42, 43, 44],
    [50, 51, 52, 53, 54],
    [60, 61, 62, 63, 64],
    # square columns
    [20, 30, 40, 50, 60],
    [21, 31, 41, 51, 61],
    [23, 33, 43, 53, 63],
    [24, 34, 44, 54, 64],
    # the middle column runs through both triangles
    [2, 12, 22, 32, 42, 52, 62, 72, 82],
    # triangle cross bars
    [11, 12, 13],
    [0, 2, 4],
    [71, 72, 73],
    [80, 82, 84],
    # triangle sides continue the square's diamond
    [0, 11, 22, 33, 44],
    [4, 13, 22, 31, 40],
    [80, 71, 62, 53, 44],
    [84, 73, 62, 51, 40],
    # the square's two long diagonals
    [20, 31, 42, 53, 64],
    [24, 33, 42, 51, 60]
  ]

def has(xs: List<&2, U32>, +x: U32, found: Bool) -> Bool:
  match xs:
    case Nil{}:
      found
    case Con{h, t}:
      has(t, x, Bool.or(found, U32.is_eq(h, x)))

def add.then(seen: Bool, x: U32, xs: List<&2, U32>) -> List<&2, U32>:
  match seen:
    case True{}:
      xs
    case False{}:
      x <> xs

# x in front of xs, unless it is already there
def add(+x: U32, +xs: List<&2, U32>) -> List<&2, U32>:
  add.then(has(xs, x, False{}), x, xs)

def addMaybe(+acc: List<&2, U32>, m: Maybe<&2, U32>) -> List<&2, U32>:
  match m:
    case None{}:
      acc
    case Some{x}:
      add(x, acc)

# p was found on this line: add its previous and next points
def hit(found: Bool, t: List<&2, U32>, prev: Maybe<&2, U32>, +acc: List<&2, U32>) -> List<&2, U32>:
  match found:
    case True{}:
      addMaybe(addMaybe(acc, prev), List.head(&2, U32, t))
    case False{}:
      acc

# the neighbours of p on one line, added in front of acc
def onLine(line: List<&2, U32>, +p: U32, prev: Maybe<&2, U32>, +acc: List<&2, U32>) -> List<&2, U32>:
  match line:
    case Nil{}:
      acc
    case Con{+h, +t}:
      onLine(t, p, Some{h}, hit(U32.is_eq(h, p), t, prev, acc))

# every point next to p, on any line, without repeats
def neighbours(ls: List<&2, List<&2, U32>>, +p: U32, +acc: List<&2, U32>) -> List<&2, U32>:
  match ls:
    case Nil{}:
      acc
    case Con{l, rest}:
      neighbours(rest, p, onLine(l, p, None{}, acc))

# ---- counts, computed from the same lines and neighbours the moves use ----

def addLine(l: List<&2, U32>, +acc: List<&2, U32>) -> List<&2, U32>:
  match l:
    case Nil{}:
      acc
    case Con{h, t}:
      addLine(t, add(h, acc))

# every point on any line, once
def points(ls: List<&2, List<&2, U32>>, +acc: List<&2, U32>) -> List<&2, U32>:
  match ls:
    case Nil{}:
      acc
    case Con{l, rest}:
      points(rest, addLine(l, acc))

def degree(+p: U32, +ls: List<&2, List<&2, U32>>) -> Nat:
  List.length(&2, U32, neighbours(ls, p, Nil{}))

# the sum of all degrees; every neighbour pair is counted twice
def degreeSum(ps: List<&2, U32>, +ls: List<&2, List<&2, U32>>) -> Nat:
  match ps:
    case Nil{}:
      0n
    case Con{p, rest}:
      Nat.add(degree(p, ls), degreeSum(rest, ls))

def withDegree(ps: List<&2, U32>, +ls: List<&2, List<&2, U32>>, +d: Nat) -> Nat:
  match ps:
    case Nil{}:
      0n
    case Con{p, rest}:
      Nat.add(U32.to_nat(Bool.to_u32(Nat.is_eq(degree(p, ls), d))), withDegree(rest, ls, d))

# q is next to p, and p is next to q
def mutual(+p: U32, ps: List<&2, U32>, +ls: List<&2, List<&2, U32>>) -> Bool:
  match ps:
    case Nil{}:
      True{}
    case Con{q, rest}:
      Bool.and(has(neighbours(ls, q, Nil{}), p, False{}), mutual(p, rest, ls))

def symmetric(ps: List<&2, U32>, +ls: List<&2, List<&2, U32>>) -> Bool:
  match ps:
    case Nil{}:
      True{}
    case Con{+p, rest}:
      Bool.and(mutual(p, neighbours(ls, p, Nil{}), ls), symmetric(rest, ls))

# how many points have 2, 3, ... 8 neighbours
def profile() -> List<&2, Nat>:
  [ withDegree(points(lines(), Nil{}), lines(), 2n),
    withDegree(points(lines(), Nil{}), lines(), 3n),
    withDegree(points(lines(), Nil{}), lines(), 4n),
    withDegree(points(lines(), Nil{}), lines(), 5n),
    withDegree(points(lines(), Nil{}), lines(), 6n),
    withDegree(points(lines(), Nil{}), lines(), 7n),
    withDegree(points(lines(), Nil{}), lines(), 8n) ]
