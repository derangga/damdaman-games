import type { PointId, Seat } from "@damdaman/engine"
import type { MatchSummary, MatchView, RoomId, SocketError } from "@damdaman/protocol"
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

/** How a match ended: the Room's `room:ended` result. The engine's own `Outcome` is a subset. */
export type MatchResult = MatchSummary["result"]

/** The socket's state. Local play is always live. `closed` is final: the socket stopped and will not retry. */
export type Connection =
	| { kind: "live" }
	| { kind: "reconnecting" }
	| { kind: "closed"; why: "replaced" | "no_seat" | "rate_limited" | "lost" }

/** The Room's side of the match. The room socket folds `room:snapshot` and `game:turn_played` into these. */
export type MatchEvent = Data.TaggedEnum<{
	snapshot: { readonly view: MatchView }
	played: { readonly view: MatchView; readonly step: AnimStep }
	/** The view changed with nothing to animate (a draw offer, a resign). The path and the queue stay. */
	updated: { readonly view: MatchView }
	/**
	 * The seat went away or came back (`game:presence`). `reconnectDeadline` is epoch ms on this client's clock, or
	 * null when the seat is back, or when the deadline is not known.
	 */
	presence: {
		readonly view: MatchView
		readonly seat: Seat
		readonly reconnectDeadline: number | null
	}
	/** `room:ended` for a match the engine did not finish itself: a timeout, a disconnect, an abort, a resign, a draw. */
	ended: { readonly view: MatchView; readonly result: MatchResult }
	/**
	 * Who pressed Rematch and when the window closes (`room:rematch_state`). `deadline` is epoch ms on this client's
	 * clock. `closed` is true when the Room says the window is over: it moved the deadline to now, which is how a Back
	 * to lobby from the other player arrives.
	 */
	rematch: {
		readonly ready: ReadonlyArray<Seat>
		readonly deadline: number
		readonly closed: boolean
	}
	/** Both pressed Rematch and the Room made the new room (`room:moved`): the match goes on there. */
	moved: { readonly roomId: RoomId }
	/** The Room answered a Rematch with `RematchClosed`: the room is not ended, or the window has passed. */
	rematchClosed: Record<never, never>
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
	/** Presses Rematch. The Room answers with `rematch` events, then `moved`. */
	rematch: () => void
	/** Back to lobby: ends the rematch window for both players. */
	leave: () => void
	/** "Resign and draw offers": the Room ends the match with the other seat the winner. */
	resign: () => void
	offerDraw: () => void
	/** Answers the other seat's offer. A decline comes back as a snapshot, an accept as the end of the match. */
	answerDraw: (accept: boolean) => void
	/** Answers a still-there check. The Room clears it with a `game:afk` whose deadline is null. */
	present: () => void
}
