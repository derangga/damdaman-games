import type { IllegalDam, IllegalTurn, PointId, Seat } from "@damdaman/engine"
import type { MatchView } from "@damdaman/protocol"

export type { MatchSetup, MatchView, PlayerCard } from "@damdaman/protocol"

/** What the board animates when a view arrives. */
export type AnimStep =
	| {
			kind: "turn"
			seat: Seat
			path: ReadonlyArray<PointId>
			captured: ReadonlyArray<PointId>
			promoted: boolean
	  }
	| { kind: "dam"; seat: Seat; points: ReadonlyArray<PointId> }

/** The error of `game:rejected`. */
export type Rejection =
	| { _tag: "IllegalTurn"; reason: IllegalTurn["reason"] }
	| { _tag: "IllegalDam"; reason: IllegalDam["reason"] }
	| { _tag: "StaleSeq"; expected: number; got: number }
	| { _tag: "NotPlaying"; status: MatchView["status"] }

/** The socket's state. Local play is always live. `closed` is final: the socket stopped and will not retry. */
export type Connection =
	| { kind: "live" }
	| { kind: "reconnecting" }
	| { kind: "closed"; why: "replaced" | "no_seat" | "lost" }

/** The Room's side of the match. The room socket folds `room:snapshot` and `game:turn_played` into these. */
export type MatchEvent =
	| { _tag: "snapshot"; view: MatchView }
	| { _tag: "played"; view: MatchView; step: AnimStep }
	/** The view changed with nothing to animate (a draw offer, a resign). The path and the queue stay. */
	| { _tag: "updated"; view: MatchView }
	| { _tag: "rejected"; error: Rejection }
	| { _tag: "connection"; state: Connection }

/** The Room, or a stand-in for it. The store never touches the engine's apply functions. */
export type MatchSource = {
	/** Delivers every event, starting with a snapshot. Returns the unsubscribe. */
	subscribe: (onEvent: (event: MatchEvent) => void) => () => void
	submitTurn: (path: ReadonlyArray<PointId>) => void
	claimDam: (points: ReadonlyArray<PointId>) => void
}
