import Base
import ./rematch.bend as R

# Lemmas for the rematch law. The model is rematch.bend, and the law is in LAWS.bend.

# what the client has received, then what it is sent next
law foldApp:
  for +ps: List<&2, R.Msg>
  for +ss: List<&2, R.Msg>
  for +c: R.Client
  for +late: Bool
  {R.fold(List.append(&2, R.Msg, ps, ss), c, late) == R.fold(ss, R.fold(ps, c, late), late) : R.Client}

def foldApp(ps, ss, c, late):
  match ps:
    case Nil{}:
      {==}
    case Con{+m, rest}:
      foldApp(rest, ss, R.clientStep(c, m, late), late)

def closedOf(+c: R.Client) -> Bool:
  match c:
    case R.Client{+w, +dl, +a, +b, +closed}:
      closed

# once the client holds "closed", no message takes it back
law closedStays:
  for +ms: List<&2, R.Msg>
  for +w: Bool
  for +dl: Bool
  for +a: Bool
  for +b: Bool
  for +late: Bool
  {closedOf(R.fold(ms, R.Client{w, dl, a, b, True{}}, late)) == True{} : Bool}

def closedStays(ms, w, dl, a, b, late):
  match ms:
    case Nil{}:
      {==}
    case Con{+m, rest}:
      match m:
        case R.MSnap{+s}:
          closedStays(rest, False{}, dl, a, b, late)
        case R.MEnded{}:
          closedStays(rest, w, dl, a, b, late)
        case R.MState{+a2, +b2, +over}:
          match w:
            case True{}:
              closedStays(rest, True{}, dl, a, b, late)
            case False{}:
              closedStays(rest, False{}, True{}, a2, b2, late)
        case R.MMoved{}:
          closedStays(rest, w, dl, a, b, late)
        case R.MRefused{}:
          closedStays(rest, w, dl, a, b, late)

# ---- the invariant ----
# V is the client after it has received what is on the way (R.fold of what is pending). It never holds "closed" while the
# room is open, `late` only follows the room closing, and a client that has caught up on an open socket holds what the
# Room says. The tree below matches in the order of its parameters, so a proof can follow it.

# V is Client{w, dl, va, vb, cl} and the room is Room{status, a, b}
def invLate(+late: Bool) -> Type:
  match late:
    case True{}:
      Empty
    case False{}:
      Unit

def invClosed(+cl: Bool, +late: Bool) -> Type:
  match cl:
    case True{}:
      Empty
    case False{}:
      invLate(late)

def invPlaying(+up: Bool, +w: Bool, +cl: Bool, +late: Bool) -> Type:
  match up:
    case True{}:
      match w:
        case True{}:
          Empty
        case False{}:
          invClosed(cl, late)
    case False{}:
      invClosed(cl, late)

def invFinished(+up: Bool, +a: Bool, +b: Bool, +w: Bool, +dl: Bool, +va: Bool, +vb: Bool, +cl: Bool, +late: Bool) -> Type:
  match up:
    case True{}:
      match w:
        case True{}:
          Empty
        case False{}:
          match dl:
            case False{}:
              Empty
            case True{}:
              match cl:
                case True{}:
                  Empty
                case False{}:
                  match late:
                    case True{}:
                      Empty
                    case False{}:
                      {va == a : Bool} & {vb == b : Bool}
    case False{}:
      invClosed(cl, late)

def invS(+up: Bool, +status: R.Status, +a: Bool, +b: Bool, +V: R.Client, +late: Bool) -> Type:
  match status:
    case R.Playing{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          invPlaying(up, w, cl, late)
    case R.Finished{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          invFinished(up, a, b, w, dl, va, vb, cl, late)
    case R.Closed{}:
      Unit

def Inv(+up: Bool, +room: R.Room, +V: R.Client, +late: Bool) -> Type:
  match room:
    case R.Room{+status, +a, +b}:
      invS(up, status, a, b, V, late)

def WInv(+w: R.World) -> Type:
  match w:
    case R.World{+room, +client, +up, pending, +late}:
      Inv(up, room, R.fold(pending, client, False{}), late)

def invStart() -> WInv(R.start()):
  Unit{}

# the client after the Room sent `sent` to its socket
def afterSend(+up: Bool, sent: List<&2, R.Msg>, +V: R.Client) -> R.Client:
  match up:
    case True{}:
      R.fold(sent, V, False{})
    case False{}:
      V

def InvAfter(+up: Bool, +room: R.Room, +V: R.Client, +late: Bool, +e: R.Ev) -> Type:
  Inv(up, R.outRoom(R.roomOut(room, e)), afterSend(up, R.outSent(R.roomOut(room, e)), V), R.lateAfter(R.roomStatus(room), e, late))

# The helpers below settle the three places where the Room picks between two outcomes (the second press, the deadline, a
# retried move), for k true and for k false.

def invPressUp(+k: Bool, +a: Bool, +b: Bool, +dl: Bool, +va: Bool, +vb: Bool) -> Inv(True{}, R.outRoom(R.pressedK(k, a, b)), R.fold(R.outSent(R.pressedK(k, a, b)), R.Client{False{}, dl, va, vb, False{}}, False{}), False{}):
  match k:
    case True{}:
      Unit{}
    case False{}:
      ({==}, {==})

def invPressDown(+k: Bool, +a: Bool, +b: Bool, +w: Bool, +dl: Bool, +va: Bool, +vb: Bool) -> Inv(False{}, R.outRoom(R.pressedK(k, a, b)), R.Client{w, dl, va, vb, False{}}, False{}):
  match k:
    case True{}:
      Unit{}
    case False{}:
      Unit{}

def invCloseUp(+k: Bool, +a: Bool, +b: Bool, +dl: Bool, +va: Bool, +vb: Bool) -> Inv(True{}, R.outRoom(R.moveOrCloseK(k, a, b)), R.fold(R.outSent(R.moveOrCloseK(k, a, b)), R.Client{False{}, dl, va, vb, False{}}, False{}), True{}):
  match k:
    case True{}:
      Unit{}
    case False{}:
      Unit{}

def invCloseDown(+k: Bool, +a: Bool, +b: Bool, +w: Bool, +dl: Bool, +va: Bool, +vb: Bool) -> Inv(False{}, R.outRoom(R.moveOrCloseK(k, a, b)), R.Client{w, dl, va, vb, False{}}, True{}):
  match k:
    case True{}:
      Unit{}
    case False{}:
      Unit{}

def invMovedUp(+k: Bool, +a: Bool, +b: Bool, +va: Bool, +vb: Bool, h: {va == a : Bool} & {vb == b : Bool}) -> Inv(True{}, R.outRoom(R.movedK(k, R.Room{R.Finished{}, a, b}, a, b)), R.fold(R.outSent(R.movedK(k, R.Room{R.Finished{}, a, b}, a, b)), R.Client{False{}, True{}, va, vb, False{}}, False{}), False{}):
  match k:
    case True{}:
      Unit{}
    case False{}:
      h

def invMovedDown(+k: Bool, +a: Bool, +b: Bool, +w: Bool, +dl: Bool, +va: Bool, +vb: Bool) -> Inv(False{}, R.outRoom(R.movedK(k, R.Room{R.Finished{}, a, b}, a, b)), R.Client{w, dl, va, vb, False{}}, False{}):
  match k:
    case True{}:
      Unit{}
    case False{}:
      Unit{}

def invRoom(+up: Bool, +room: R.Room, +V: R.Client, +late: Bool, +e: R.Ev, h: Inv(up, room, V, late)) -> InvAfter(up, room, V, late, e):
  match up:
    case True{}:
      match room:
        case R.Room{+status, +a, +b}:
          match status:
            case R.Playing{}:
              match V:
                case R.Client{+w, +dl, +va, +vb, +cl}:
                  match w:
                    case True{}:
                      match h:
                    case False{}:
                      match cl:
                        case True{}:
                          match h:
                        case False{}:
                          match late:
                            case True{}:
                              match h:
                            case False{}:
                              match e:
                                case R.EEnds{}:
                                  ({==}, {==})
                                case R.ERecv{}:
                                  Unit{}
                                case R.EPress{+seat, +stuck}:
                                  Unit{}
                                case R.EDrop{}:
                                  Unit{}
                                case R.EReconnect{}:
                                  Unit{}
                                case R.EDeadline{}:
                                  Unit{}
                                case R.EMoved{}:
                                  Unit{}
            case R.Finished{}:
              match V:
                case R.Client{+w, +dl, +va, +vb, +cl}:
                  match w:
                    case True{}:
                      match h:
                    case False{}:
                      match dl:
                        case False{}:
                          match h:
                        case True{}:
                          match cl:
                            case True{}:
                              match h:
                            case False{}:
                              match late:
                                case True{}:
                                  match h:
                                case False{}:
                                  match e:
                                    case R.EEnds{}:
                                      h
                                    case R.ERecv{}:
                                      h
                                    case R.EPress{+seat, +stuck}:
                                      invPressUp(Bool.and(R.both(Bool.or(a, seat), Bool.or(b, Bool.not(seat))), Bool.not(stuck)), Bool.or(a, seat), Bool.or(b, Bool.not(seat)), True{}, va, vb)
                                    case R.EDrop{}:
                                      h
                                    case R.EReconnect{}:
                                      h
                                    case R.EDeadline{}:
                                      invCloseUp(R.both(a, b), a, b, True{}, va, vb)
                                    case R.EMoved{}:
                                      invMovedUp(R.both(a, b), a, b, va, vb, h)
            case R.Closed{}:
              match V:
                case R.Client{+w, +dl, +va, +vb, +cl}:
                  match e:
                    case R.EEnds{}:
                      Unit{}
                    case R.ERecv{}:
                      Unit{}
                    case R.EPress{+seat, +stuck}:
                      match seat:
                        case True{}:
                          Unit{}
                        case False{}:
                          Unit{}
                    case R.EDrop{}:
                      Unit{}
                    case R.EReconnect{}:
                      Unit{}
                    case R.EDeadline{}:
                      Unit{}
                    case R.EMoved{}:
                      Unit{}
    case False{}:
      match room:
        case R.Room{+status, +a, +b}:
          match status:
            case R.Playing{}:
              match V:
                case R.Client{+w, +dl, +va, +vb, +cl}:
                  match cl:
                    case True{}:
                      match h:
                    case False{}:
                      match late:
                        case True{}:
                          match h:
                        case False{}:
                          match e:
                            case R.EEnds{}:
                              Unit{}
                            case R.ERecv{}:
                              Unit{}
                            case R.EPress{+seat, +stuck}:
                              Unit{}
                            case R.EDrop{}:
                              Unit{}
                            case R.EReconnect{}:
                              Unit{}
                            case R.EDeadline{}:
                              Unit{}
                            case R.EMoved{}:
                              Unit{}
            case R.Finished{}:
              match V:
                case R.Client{+w, +dl, +va, +vb, +cl}:
                  match cl:
                    case True{}:
                      match h:
                    case False{}:
                      match late:
                        case True{}:
                          match h:
                        case False{}:
                          match e:
                            case R.EEnds{}:
                              Unit{}
                            case R.ERecv{}:
                              Unit{}
                            case R.EPress{+seat, +stuck}:
                              invPressDown(Bool.and(R.both(Bool.or(a, seat), Bool.or(b, Bool.not(seat))), Bool.not(stuck)), Bool.or(a, seat), Bool.or(b, Bool.not(seat)), w, dl, va, vb)
                            case R.EDrop{}:
                              Unit{}
                            case R.EReconnect{}:
                              Unit{}
                            case R.EDeadline{}:
                              invCloseDown(R.both(a, b), a, b, w, dl, va, vb)
                            case R.EMoved{}:
                              invMovedDown(R.both(a, b), a, b, w, dl, va, vb)
            case R.Closed{}:
              match V:
                case R.Client{+w, +dl, +va, +vb, +cl}:
                  match e:
                    case R.EEnds{}:
                      Unit{}
                    case R.ERecv{}:
                      Unit{}
                    case R.EPress{+seat, +stuck}:
                      match seat:
                        case True{}:
                          Unit{}
                        case False{}:
                          Unit{}
                    case R.EDrop{}:
                      Unit{}
                    case R.EReconnect{}:
                      Unit{}
                    case R.EDeadline{}:
                      Unit{}
                    case R.EMoved{}:
                      Unit{}

# ---- the events the Room does not decide: receive, drop, reconnect ----

def disc(+b: Bool) -> Type:
  match b:
    case False{}:
      Empty
    case True{}:
      Unit

def trueNeFalse(e: {True{} == False{} : Bool}) -> Empty:
  %e : disc(_)
  Unit{}

# a client that holds "closed" while the room is open has broken the invariant
def invClosedEmptyP(+up: Bool, +a: Bool, +b: Bool, +V: R.Client, +late: Bool, e: {closedOf(V) == True{} : Bool}, h: Inv(up, R.Room{R.Playing{}, a, b}, V, late)) -> Empty:
  match up:
    case True{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match w:
            case True{}:
              h
            case False{}:
              match cl:
                case True{}:
                  h
                case False{}:
                  trueNeFalse(Equal.sym(Bool, False{}, True{}, e))
    case False{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match cl:
            case True{}:
              h
            case False{}:
              trueNeFalse(Equal.sym(Bool, False{}, True{}, e))

def invClosedEmptyF(+up: Bool, +a: Bool, +b: Bool, +V: R.Client, +late: Bool, e: {closedOf(V) == True{} : Bool}, h: Inv(up, R.Room{R.Finished{}, a, b}, V, late)) -> Empty:
  match up:
    case True{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match w:
            case True{}:
              h
            case False{}:
              match dl:
                case False{}:
                  h
                case True{}:
                  match cl:
                    case True{}:
                      h
                    case False{}:
                      trueNeFalse(Equal.sym(Bool, False{}, True{}, e))
    case False{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match cl:
            case True{}:
              h
            case False{}:
              trueNeFalse(Equal.sym(Bool, False{}, True{}, e))

# `late` is true only for a closed room
def invLateEmptyP(+up: Bool, +a: Bool, +b: Bool, +V: R.Client, h: Inv(up, R.Room{R.Playing{}, a, b}, V, True{})) -> Empty:
  match up:
    case True{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match w:
            case True{}:
              h
            case False{}:
              match cl:
                case True{}:
                  h
                case False{}:
                  h
    case False{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match cl:
            case True{}:
              h
            case False{}:
              h

def invLateEmptyF(+up: Bool, +a: Bool, +b: Bool, +V: R.Client, h: Inv(up, R.Room{R.Finished{}, a, b}, V, True{})) -> Empty:
  match up:
    case True{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match w:
            case True{}:
              h
            case False{}:
              match dl:
                case False{}:
                  h
                case True{}:
                  match cl:
                    case True{}:
                      h
                    case False{}:
                      h
    case False{}:
      match V:
        case R.Client{+w, +dl, +va, +vb, +cl}:
          match cl:
            case True{}:
              h
            case False{}:
              h

# EDrop: what is on the way is lost, and the client keeps what it holds
def invDrop(+up: Bool, +room: R.Room, +client: R.Client, +pending: List<&2, R.Msg>, +late: Bool, h: Inv(up, room, R.fold(pending, client, False{}), late)) -> Inv(False{}, room, R.dropped(client), late):
  match room:
    case R.Room{+status, +a, +b}:
      match status:
        case R.Playing{}:
          match client:
            case R.Client{+w, +dl, +ca, +cb, +cl}:
              match cl:
                case True{}:
                  invClosedEmptyP(up, a, b, R.fold(pending, R.Client{w, dl, ca, cb, True{}}, False{}), late, closedStays(pending, w, dl, ca, cb, False{}), h)
                case False{}:
                  match late:
                    case True{}:
                      invLateEmptyP(up, a, b, R.fold(pending, R.Client{w, dl, ca, cb, False{}}, False{}), h)
                    case False{}:
                      Unit{}
        case R.Finished{}:
          match client:
            case R.Client{+w, +dl, +ca, +cb, +cl}:
              match cl:
                case True{}:
                  invClosedEmptyF(up, a, b, R.fold(pending, R.Client{w, dl, ca, cb, True{}}, False{}), late, closedStays(pending, w, dl, ca, cb, False{}), h)
                case False{}:
                  match late:
                    case True{}:
                      invLateEmptyF(up, a, b, R.fold(pending, R.Client{w, dl, ca, cb, False{}}, False{}), h)
                    case False{}:
                      Unit{}
        case R.Closed{}:
          match client:
            case R.Client{+w, +dl, +ca, +cb, +cl}:
              Unit{}

# EReconnect: the snapshot and the state make a client that was down current again
def invReconnect(+up: Bool, +room: R.Room, +client: R.Client, +pending: List<&2, R.Msg>, +late: Bool, h: Inv(up, room, R.fold(pending, client, False{}), late)) -> WInv(R.reconnect(room, client, up, pending, late)):
  match up:
    case True{}:
      h
    case False{}:
      match room:
        case R.Room{+status, +a, +b}:
          match status:
            case R.Playing{}:
              match client:
                case R.Client{+w, +dl, +ca, +cb, +cl}:
                  match cl:
                    case True{}:
                      Empty.absurd(Inv(True{}, R.Room{R.Playing{}, a, b}, R.fold([R.MSnap{R.Playing{}}], R.Client{w, dl, ca, cb, True{}}, False{}), late), invClosedEmptyP(False{}, a, b, R.fold(pending, R.Client{w, dl, ca, cb, True{}}, False{}), late, closedStays(pending, w, dl, ca, cb, False{}), h))
                    case False{}:
                      match late:
                        case True{}:
                          Empty.absurd(Inv(True{}, R.Room{R.Playing{}, a, b}, R.fold([R.MSnap{R.Playing{}}], R.Client{w, dl, ca, cb, False{}}, False{}), True{}), invLateEmptyP(False{}, a, b, R.fold(pending, R.Client{w, dl, ca, cb, False{}}, False{}), h))
                        case False{}:
                          Unit{}
            case R.Finished{}:
              match client:
                case R.Client{+w, +dl, +ca, +cb, +cl}:
                  match cl:
                    case True{}:
                      Empty.absurd(Inv(True{}, R.Room{R.Finished{}, a, b}, R.fold([R.MSnap{R.Finished{}}, R.MState{a, b, False{}}], R.Client{w, dl, ca, cb, True{}}, False{}), late), invClosedEmptyF(False{}, a, b, R.fold(pending, R.Client{w, dl, ca, cb, True{}}, False{}), late, closedStays(pending, w, dl, ca, cb, False{}), h))
                    case False{}:
                      match late:
                        case True{}:
                          Empty.absurd(Inv(True{}, R.Room{R.Finished{}, a, b}, R.fold([R.MSnap{R.Finished{}}, R.MState{a, b, False{}}], R.Client{w, dl, ca, cb, False{}}, False{}), True{}), invLateEmptyF(False{}, a, b, R.fold(pending, R.Client{w, dl, ca, cb, False{}}, False{}), h))
                        case False{}:
                          ({==}, {==})
            case R.Closed{}:
              match a:
                case True{}:
                  match b:
                    case True{}:
                      match client:
                        case R.Client{+w, +dl, +ca, +cb, +cl}:
                          Unit{}
                    case False{}:
                      match client:
                        case R.Client{+w, +dl, +ca, +cb, +cl}:
                          Unit{}
                case False{}:
                  match client:
                    case R.Client{+w, +dl, +ca, +cb, +cl}:
                      Unit{}

# the four events the Room decides: the pending list grows by what it sent, if the socket is up
def invVia(+room: R.Room, +client: R.Client, +up: Bool, +pending: List<&2, R.Msg>, +late: Bool, +e: R.Ev, h: Inv(up, room, R.fold(pending, client, False{}), late)) -> WInv(R.viaRoom(room, client, up, pending, late, e)):
  match up:
    case True{}:
      %Equal.sym(R.Client, R.fold(List.append(&2, R.Msg, pending, R.outSent(R.roomOut(room, e))), client, False{}), R.fold(R.outSent(R.roomOut(room, e)), R.fold(pending, client, False{}), False{}), foldApp(pending, R.outSent(R.roomOut(room, e)), client, False{})) : Inv(True{}, R.outRoom(R.roomOut(room, e)), _, R.lateAfter(R.roomStatus(room), e, late))
      invRoom(True{}, room, R.fold(pending, client, False{}), late, e, h)
    case False{}:
      invRoom(False{}, room, R.fold(pending, client, False{}), late, e, h)

# ERecv: the client reads the next message with the real `late`, and the view with False (an open room has no late)
def invRecv(+up: Bool, +room: R.Room, +client: R.Client, +m: R.Msg, +rest: List<&2, R.Msg>, +late: Bool, h: Inv(up, room, R.fold(rest, R.clientStep(client, m, False{}), False{}), late)) -> Inv(up, room, R.fold(rest, R.clientStep(client, m, late), False{}), late):
  match room:
    case R.Room{+status, +a, +b}:
      match status:
        case R.Playing{}:
          match late:
            case True{}:
              Empty.absurd(Inv(up, R.Room{R.Playing{}, a, b}, R.fold(rest, R.clientStep(client, m, True{}), False{}), True{}), invLateEmptyP(up, a, b, R.fold(rest, R.clientStep(client, m, False{}), False{}), h))
            case False{}:
              h
        case R.Finished{}:
          match late:
            case True{}:
              Empty.absurd(Inv(up, R.Room{R.Finished{}, a, b}, R.fold(rest, R.clientStep(client, m, True{}), False{}), True{}), invLateEmptyF(up, a, b, R.fold(rest, R.clientStep(client, m, False{}), False{}), h))
            case False{}:
              h
        case R.Closed{}:
          Unit{}

def invStep(+e: R.Ev, +w: R.World, h: WInv(w)) -> WInv(R.step(w, e)):
  match e:
    case R.ERecv{}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          match pending:
            case Nil{}:
              h
            case Con{+m, rest}:
              invRecv(up, room, client, m, rest, late, h)
    case R.EDrop{}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          invDrop(up, room, client, pending, late, h)
    case R.EReconnect{}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          invReconnect(up, room, client, pending, late, h)
    case R.EEnds{}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          invVia(room, client, up, pending, late, R.EEnds{}, h)
    case R.EPress{+seat, +stuck}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          invVia(room, client, up, pending, late, R.EPress{seat, stuck}, h)
    case R.EDeadline{}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          invVia(room, client, up, pending, late, R.EDeadline{}, h)
    case R.EMoved{}:
      match w:
        case R.World{+room, +client, +up, +pending, +late}:
          invVia(room, client, up, pending, late, R.EMoved{}, h)

# every list of events leaves the world in the invariant (the list is newest first)
def invRun(+evs: List<&2, R.Ev>) -> WInv(R.run(evs)):
  match evs:
    case Nil{}:
      invStart()
    case Con{+e, rest}:
      invStep(e, R.run(rest), invRun(rest))

# ---- the law: from the invariant to "Rematch is on" ----

# "If the window is open and the client has received every message the Room sent, the client holds the deadline and
# Rematch is on", as one Bool: false only when the premise holds and the conclusion does not
def lawImp(+w: R.World) -> Bool:
  Bool.or(Bool.not(Bool.and(R.windowOpen(w), R.caughtUp(w))), R.deadlineAndOn(w))

# a client that holds what the room says, with not both seats ready, shows the countdown
def liveOn(+a: Bool, +b: Bool, +ca: Bool, +cb: Bool, ha: {ca == a : Bool}, hb: {cb == b : Bool}, nb: {R.both(a, b) == False{} : Bool}) -> {R.isOn(R.kindOf(R.Client{False{}, True{}, ca, cb, False{}}, False{})) == True{} : Bool}:
  match a:
    case True{}:
      match b:
        case True{}:
          Empty.absurd({R.isOn(R.kindOf(R.Client{False{}, True{}, ca, cb, False{}}, False{})) == True{} : Bool}, trueNeFalse(nb))
        case False{}:
          %Equal.sym(Bool, ca, True{}, ha) : {R.isOn(R.kindOf(R.Client{False{}, True{}, _, cb, False{}}, False{})) == True{} : Bool}
          %Equal.sym(Bool, cb, False{}, hb) : {R.isOn(R.kindOf(R.Client{False{}, True{}, True{}, _, False{}}, False{})) == True{} : Bool}
          {==}
    case False{}:
      %Equal.sym(Bool, ca, False{}, ha) : {R.isOn(R.kindOf(R.Client{False{}, True{}, _, cb, False{}}, False{})) == True{} : Bool}
      {==}

def lawImpHolds(+up: Bool, +pending: List<&2, R.Msg>, +room: R.Room, +client: R.Client, +late: Bool, h: Inv(up, room, R.fold(pending, client, False{}), late)) -> {lawImp(R.World{room, client, up, pending, late}) == True{} : Bool}:
  match up:
    case False{}:
      match room:
        case R.Room{+status, +a, +b}:
          match status:
            case R.Playing{}:
              {==}
            case R.Finished{}:
              match a:
                case True{}:
                  match b:
                    case True{}:
                      {==}
                    case False{}:
                      {==}
                case False{}:
                  {==}
            case R.Closed{}:
              {==}
    case True{}:
      match pending:
        case Con{+m, rest}:
          match room:
            case R.Room{+status, +a, +b}:
              match status:
                case R.Playing{}:
                  {==}
                case R.Finished{}:
                  match a:
                    case True{}:
                      match b:
                        case True{}:
                          {==}
                        case False{}:
                          {==}
                    case False{}:
                      {==}
                case R.Closed{}:
                  {==}
        case Nil{}:
          match room:
            case R.Room{+status, +a, +b}:
              match status:
                case R.Playing{}:
                  {==}
                case R.Finished{}:
                  match a:
                    case True{}:
                      match b:
                        case True{}:
                          {==}
                        case False{}:
                          match client:
                            case R.Client{+w, +dl, +ca, +cb, +cl}:
                              match w:
                                case True{}:
                                  match h:
                                case False{}:
                                  match dl:
                                    case False{}:
                                      match h:
                                    case True{}:
                                      match cl:
                                        case True{}:
                                          match h:
                                        case False{}:
                                          match late:
                                            case True{}:
                                              match h:
                                            case False{}:
                                              (ha, hb) = h
                                              liveOn(True{}, False{}, ca, cb, ha, hb, {==})
                    case False{}:
                      match client:
                        case R.Client{+w, +dl, +ca, +cb, +cl}:
                          match w:
                            case True{}:
                              match h:
                            case False{}:
                              match dl:
                                case False{}:
                                  match h:
                                case True{}:
                                  match cl:
                                    case True{}:
                                      match h:
                                    case False{}:
                                      match late:
                                        case True{}:
                                          match h:
                                        case False{}:
                                          (ha, hb) = h
                                          liveOn(False{}, b, ca, cb, ha, hb, {==})
                case R.Closed{}:
                  {==}

def lawWorld(+w: R.World, h: WInv(w)) -> {lawImp(w) == True{} : Bool}:
  match w:
    case R.World{+room, +client, +up, +pending, +late}:
      lawImpHolds(up, pending, room, client, late, h)

# every list of events gives a world where the law holds
def lawRun(+evs: List<&2, R.Ev>) -> {lawImp(R.run(evs)) == True{} : Bool}:
  lawWorld(R.run(evs), invRun(evs))

# from "p, and p implies c" to c
def mpImp(+p: Bool, +c: Bool, e: {p == True{} : Bool}, i: {Bool.or(Bool.not(p), c) == True{} : Bool}) -> {c == True{} : Bool}:
  match p:
    case True{}:
      i
    case False{}:
      Empty.absurd({c == True{} : Bool}, trueNeFalse(Equal.sym(Bool, False{}, True{}, e)))
