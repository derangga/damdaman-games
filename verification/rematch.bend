import Base

# The model of the rematch window: the Room and one client as pure step functions over a list of events.
# The window runs from the end of the match to a rematch or the close of the room. Not modelled: play, draws, the
# still-there check, `seq` (conformance fails if the real client ever ignores or resyncs on a message here), the
# numeric deadline (a message says only whether it is already over), the other seat's client (the same code, with
# `you` the other way round), and the timing of a late press (the deadline event closes the window at once).
#
# The client is seat A's. Seat B only presses.
#
# Mirrors, in apps/worker/src/domain/room.ts: endMatch, rematch (the press), closeRoom, startRematch and sendSnapshot,
# and in apps/web: the room-socket handlers, rematchAtom in match/store.ts and rematchStatus in match/rematch.ts.

# the Room's status
type Status is Data:
  Playing{}
  Finished{}
  Closed{}

# `a` and `b`: the seat is in rematch_ready
type Room is Data:
  Room{status: Status, a: Bool, b: Bool}

# what the Room sends to seat A's socket
type Msg is Data:
  MSnap{status: Status}
  MEnded{}
  MState{a: Bool, b: Bool, over: Bool}
  MMoved{}
  MRefused{}

# the client: `waiting` is room-socket's wait for a snapshot, `dl` is "holds the deadline", `a` and `b` are the ready
# seats it was told, `closed` is "the Room said the window is over" (the rematch atom's `closed`, or a closed room)
type Client is Data:
  Client{waiting: Bool, dl: Bool, a: Bool, b: Bool, closed: Bool}

type Ev is Data:
  EEnds{}
  ERecv{}
  EPress{a: Bool, stuck: Bool}
  EDrop{}
  EReconnect{}
  EDeadline{}
  EMoved{}

type Out is Data:
  Out{room: Room, sent: List<&2, Msg>}

# `pending`: sent on the open socket and not yet received. `late`: the rematch deadline has passed.
type World is Data:
  World{room: Room, client: Client, up: Bool, pending: List<&2, Msg>, late: Bool}

type Shown is Data:
  KPending{}
  KOpen{}
  KWaiting{}
  KStarting{}
  KClosed{}

# ---- the Room ----

def isClosed(+s: Status) -> Bool:
  match s:
    case Playing{}:
      False{}
    case Finished{}:
      False{}
    case Closed{}:
      True{}

def both(+a: Bool, +b: Bool) -> Bool:
  Bool.and(a, b)

# the move to the new room went through: the Room closed with no release and told both seats
def moveOut(+a: Bool, +b: Bool) -> Out:
  Out{Room{Closed{}, a, b}, [MMoved{}]}

# closeRoom: ready empties, and the window is over now
def closeOut() -> Out:
  Out{Room{Closed{}, False{}, False{}}, [MState{False{}, False{}, True{}}]}

def endOut(+status: Status, +r: Room) -> Out:
  match status:
    case Playing{}:
      # endMatch: `room:ended`, then `room:rematch_state` with nobody ready and the deadline
      Out{Room{Finished{}, False{}, False{}}, [MEnded{}, MState{False{}, False{}, False{}}]}
    case Finished{}:
      Out{r, Nil{}}
    case Closed{}:
      Out{r, Nil{}}

# `k`: the second seat pressed and the move goes through at once. `stuck`: the move to the new room fails the first time,
# and a later EMoved (or EDeadline) retries it.
def pressedK(+k: Bool, +a: Bool, +b: Bool) -> Out:
  Bool.pick(Out, k, Out{Room{Closed{}, a, b}, [MState{a, b, False{}}, MMoved{}]}, Out{Room{Finished{}, a, b}, [MState{a, b, False{}}]})

def pressed(+a: Bool, +b: Bool, +stuck: Bool) -> Out:
  pressedK(Bool.and(both(a, b), Bool.not(stuck)), a, b)

def pressOut(+status: Status, +r: Room, +seat: Bool, +stuck: Bool, +a: Bool, +b: Bool) -> Out:
  match status:
    case Playing{}:
      # seat A's screen has no Rematch button here, and seat B's refusal goes to seat B
      Out{r, Nil{}}
    case Finished{}:
      # a repeat changes nothing, and both seats get the state
      pressed(Bool.or(a, seat), Bool.or(b, Bool.not(seat)), stuck)
    case Closed{}:
      # RematchClosed goes to the sender only
      Out{r, Bool.pick(List<&2, Msg>, seat, [MRefused{}], Nil{})}

def moveOrCloseK(+k: Bool, +a: Bool, +b: Bool) -> Out:
  Bool.pick(Out, k, moveOut(a, b), closeOut())

def deadlineOut(+status: Status, +r: Room, +a: Bool, +b: Bool) -> Out:
  match status:
    case Playing{}:
      Out{r, Nil{}}
    case Finished{}:
      moveOrCloseK(both(a, b), a, b)
    case Closed{}:
      Out{r, Nil{}}

def movedK(+k: Bool, +r: Room, +a: Bool, +b: Bool) -> Out:
  Bool.pick(Out, k, moveOut(a, b), Out{r, Nil{}})

# the retry of a stuck move: it goes through
def movedOut(+status: Status, +r: Room, +a: Bool, +b: Bool) -> Out:
  match status:
    case Playing{}:
      Out{r, Nil{}}
    case Finished{}:
      movedK(both(a, b), r, a, b)
    case Closed{}:
      Out{r, Nil{}}

def roomOut(+r: Room, +e: Ev) -> Out:
  match r:
    case Room{+status, +a, +b}:
      match e:
        case EEnds{}:
          endOut(status, r)
        case EPress{+seat, +stuck}:
          pressOut(status, r, seat, stuck, a, b)
        case EDeadline{}:
          deadlineOut(status, r, a, b)
        case EMoved{}:
          movedOut(status, r, a, b)
        case ERecv{}:
          Out{r, Nil{}}
        case EDrop{}:
          Out{r, Nil{}}
        case EReconnect{}:
          Out{r, Nil{}}

# sendSnapshot: the view, `room:moved` for a room that closed by a move, and the state for an `ended` room
def snapsOf(+r: Room) -> List<&2, Msg>:
  match r:
    case Room{+status, +a, +b}:
      match status:
        case Playing{}:
          [MSnap{Playing{}}]
        case Finished{}:
          [MSnap{Finished{}}, MState{a, b, False{}}]
        case Closed{}:
          Bool.pick(List<&2, Msg>, both(a, b), [MSnap{Closed{}}, MMoved{}], [MSnap{Closed{}}])

# ---- the client ----

def onState(+waiting: Bool, +c: Client, +a: Bool, +b: Bool, +over: Bool, +late: Bool) -> Client:
  match waiting:
    case True{}:
      c
    case False{}:
      match c:
        case Client{+w, +dl, +ca, +cb, +closed}:
          Client{False{}, True{}, a, b, Bool.or(closed, Bool.or(over, late))}

# `late`: the rematch deadline has passed, so the client reads a state that arrives now as the end of the window
def clientStep(+c: Client, +m: Msg, +late: Bool) -> Client:
  match c:
    case Client{+w, +dl, +a, +b, +closed}:
      match m:
        case MSnap{+s}:
          Client{False{}, dl, a, b, Bool.or(closed, isClosed(s))}
        case MEnded{}:
          c
        case MState{+a2, +b2, +over}:
          onState(w, c, a2, b2, over, late)
        case MMoved{}:
          c
        case MRefused{}:
          Client{w, dl, a, b, True{}}

# the client after it has received the messages, in order
def fold(ms: List<&2, Msg>, +c: Client, +late: Bool) -> Client:
  match ms:
    case Nil{}:
      c
    case Con{+m, rest}:
      fold(rest, clientStep(c, m, late), late)

# the socket closed: room-socket waits for a snapshot, and the rematch atom stays as it was
def dropped(+c: Client) -> Client:
  match c:
    case Client{+w, +dl, +a, +b, +closed}:
      Client{True{}, dl, a, b, closed}

def shut(+closed: Bool, +both: Bool, +dl: Bool, +late: Bool) -> Bool:
  Bool.or(closed, Bool.and(Bool.not(both), Bool.and(dl, late)))

def kindOf4(+shut: Bool, +both: Bool, +dl: Bool, +a: Bool) -> Shown:
  match shut:
    case True{}:
      KClosed{}
    case False{}:
      match both:
        case True{}:
          KStarting{}
        case False{}:
          match dl:
            case False{}:
              KPending{}
            case True{}:
              Bool.pick(Shown, a, KWaiting{}, KOpen{})

# rematchStatus(rematch, "A", room, now): `now >= deadline` is `late`
def kindOf(+c: Client, +late: Bool) -> Shown:
  match c:
    case Client{+w, +dl, +a, +b, +closed}:
      kindOf4(shut(closed, both(a, b), dl, late), both(a, b), dl, a)

def isOn(+k: Shown) -> Bool:
  match k:
    case KPending{}:
      False{}
    case KOpen{}:
      True{}
    case KWaiting{}:
      True{}
    case KStarting{}:
      False{}
    case KClosed{}:
      False{}

# ---- the world ----

def start() -> World:
  World{Room{Playing{}, False{}, False{}}, Client{False{}, False{}, False{}, False{}, False{}}, True{}, Nil{}, False{}}

# a message sent to a socket that is down is not queued
def queue(+up: Bool, pending: List<&2, Msg>, sent: List<&2, Msg>) -> List<&2, Msg>:
  match up:
    case True{}:
      List.append(&2, Msg, pending, sent)
    case False{}:
      pending

# the deadline passing while the room is `ended`
def lateAfter(+status: Status, +e: Ev, +late: Bool) -> Bool:
  match status:
    case Finished{}:
      match e:
        case EDeadline{}:
          True{}
        case _:
          late
    case Playing{}:
      late
    case Closed{}:
      late

def roomStatus(+r: Room) -> Status:
  match r:
    case Room{+status, +a, +b}:
      status

def outRoom(o: Out) -> Room:
  match o:
    case Out{+room, sent}:
      room

def outSent(o: Out) -> List<&2, Msg>:
  match o:
    case Out{room, +sent}:
      sent

def viaRoom(+room: Room, +client: Client, +up: Bool, pending: List<&2, Msg>, +late: Bool, +e: Ev) -> World:
  World{outRoom(roomOut(room, e)), client, up, queue(up, pending, outSent(roomOut(room, e))), lateAfter(roomStatus(room), e, late)}

def recv(+room: Room, +client: Client, +up: Bool, pending: List<&2, Msg>, +late: Bool) -> World:
  match pending:
    case Nil{}:
      World{room, client, up, Nil{}, late}
    case Con{+m, rest}:
      World{room, clientStep(client, m, late), up, rest, late}

def reconnect(+room: Room, +client: Client, +up: Bool, pending: List<&2, Msg>, +late: Bool) -> World:
  match up:
    case True{}:
      World{room, client, True{}, pending, late}
    case False{}:
      World{room, client, True{}, snapsOf(room), late}

def step(+w: World, +e: Ev) -> World:
  match w:
    case World{+room, +client, +up, pending, +late}:
      match e:
        case ERecv{}:
          recv(room, client, up, pending, late)
        case EDrop{}:
          World{room, dropped(client), False{}, Nil{}, late}
        case EReconnect{}:
          reconnect(room, client, up, pending, late)
        case _:
          viaRoom(room, client, up, pending, late, e)

def run(evs: List<&2, Ev>) -> World:
  match evs:
    case Nil{}:
      start()
    case Con{+e, rest}:
      step(run(rest), e)

# ---- the law ----
# "Rematch is on": the result screen shows the countdown, so the zone is `open` (the button) or `waiting` (this seat pressed).

def isNilMsgs(ms: List<&2, Msg>) -> Bool:
  match ms:
    case Nil{}:
      True{}
    case Con{m, rest}:
      False{}

def isFinished(+s: Status) -> Bool:
  match s:
    case Playing{}:
      False{}
    case Finished{}:
      True{}
    case Closed{}:
      False{}

# the window is open: the room is `ended` and the move to a new room has not started
def windowOpen(+w: World) -> Bool:
  match w:
    case World{+room, +client, +up, pending, +late}:
      match room:
        case Room{+status, +a, +b}:
          Bool.and(isFinished(status), Bool.not(both(a, b)))

# the client has received every message the Room sent it: the socket is up and nothing is on the way
def caughtUp(+w: World) -> Bool:
  match w:
    case World{+room, +client, +up, pending, +late}:
      Bool.and(up, isNilMsgs(pending))

# the client holds the deadline and Rematch is on
def deadlineAndOn(+w: World) -> Bool:
  match w:
    case World{+room, +client, +up, pending, +late}:
      match client:
        case Client{+waiting, +dl, +a, +b, +closed}:
          Bool.and(dl, isOn(kindOf(client, late)))
