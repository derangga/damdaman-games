import type { PointId, Seat } from "@damdaman/engine"
import type { MatchSummary, MatchView, RoomId, SocketError, Title } from "@damdaman/protocol"
import { Data } from "effect"

export type { MatchSetup, MatchView, PlayerCard } from "@damdaman/protocol"

export type AnimStep =
	| {
			kind: "turn"
			seat: Seat
			path: ReadonlyArray<PointId>
			captured: ReadonlyArray<PointId>
			promoted: boolean
	  }
	| { kind: "dam"; seat: Seat; points: ReadonlyArray<PointId> }

export type Rejection = SocketError

export type MatchResult = MatchSummary["result"]

/** `closed` is final: the socket will not retry. */
export type Connection =
	| { kind: "live" }
	| { kind: "reconnecting" }
	| { kind: "closed"; why: "replaced" | "no_seat" | "rate_limited" | "lost" }

export type MatchEvent = Data.TaggedEnum<{
	snapshot: { readonly view: MatchView }
	played: { readonly view: MatchView; readonly step: AnimStep }
	updated: { readonly view: MatchView }
	/** `reconnectDeadline` is epoch ms on this client's clock, null when the seat is back or the time is unknown. */
	presence: {
		readonly view: MatchView
		readonly seat: Seat
		readonly reconnectDeadline: number | null
	}
	ended: { readonly view: MatchView; readonly result: MatchResult }
	/** `deadline` is epoch ms on this client's clock. A Back to lobby from the other player arrives as `closed`. */
	rematch: {
		readonly ready: ReadonlyArray<Seat>
		readonly deadline: number
		readonly closed: boolean
	}
	moved: { readonly roomId: RoomId }
	rematchClosed: Record<never, never>
	/** What an online win unlocked. The Room sends it to the winner alone. */
	titles: { readonly unlocked: ReadonlyArray<Title> }
	rejected: { readonly error: Rejection }
	connection: { readonly state: Connection }
}>
export const MatchEvent = Data.taggedEnum<MatchEvent>()

/** The Room, or a stand-in for it. The store never calls the engine's apply functions. */
export type MatchSource = {
	/** Delivers every event, starting with a snapshot. Returns the unsubscribe. */
	subscribe: (onEvent: (event: MatchEvent) => void) => () => void
	submitTurn: (path: ReadonlyArray<PointId>) => void
	claimDam: (points: ReadonlyArray<PointId>) => void
	rematch: () => void
	leave: () => void
	resign: () => void
	offerDraw: () => void
	answerDraw: (accept: boolean) => void
	present: () => void
}
