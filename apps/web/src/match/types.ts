import type { PointId, Seat } from "@damdaman/engine"
import type { MatchView, SocketError } from "@damdaman/protocol"
import { Data } from "effect"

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
export type Rejection = SocketError

/** The socket's state. Local play is always live. `closed` is final: the socket stopped and will not retry. */
export type Connection =
	| { kind: "live" }
	| { kind: "reconnecting" }
	| { kind: "closed"; why: "replaced" | "no_seat" | "lost" }

/** The Room's side of the match. The room socket folds `room:snapshot` and `game:turn_played` into these. */
export type MatchEvent = Data.TaggedEnum<{
	snapshot: { readonly view: MatchView }
	played: { readonly view: MatchView; readonly step: AnimStep }
	/** The view changed with nothing to animate (a draw offer, a resign). The path and the queue stay. */
	updated: { readonly view: MatchView }
	rejected: { readonly error: Rejection }
	connection: { readonly state: Connection }
}>
export const MatchEvent = Data.taggedEnum<MatchEvent>()

/** The Room, or a stand-in for it. The store never touches the engine's apply functions. */
export type MatchSource = {
	/** Delivers every event, starting with a snapshot. Returns the unsubscribe. */
	subscribe: (onEvent: (event: MatchEvent) => void) => () => void
	submitTurn: (path: ReadonlyArray<PointId>) => void
	claimDam: (points: ReadonlyArray<PointId>) => void
}
