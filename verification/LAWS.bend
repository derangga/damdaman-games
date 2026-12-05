import Base
import ./board.bend as B

# The board counts from docs/architecture/system-reference.md, "Laws to prove".
# A count is a computation, so each law is proven by evaluation: the checker
# runs the board code and compares the result with the number.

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
