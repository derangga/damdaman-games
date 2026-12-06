import type { Seat } from "@damdaman/engine"
import type { RoomStatus } from "@damdaman/protocol"
import { reading } from "./clock"
import type { Rematch } from "./store"

/** "Timers": the window for a rematch after the match ends. */
export const REMATCH_MS = 15_000

/** The ring: seconds and how full it is, counted down over the window. */
type Ring = ReturnType<typeof reading>

/**
 * What the rematch zone of the result screen shows. `pending`: the Room has not said who is ready or when the window
 * closes yet (the message follows the snapshot at once). `open`: nobody or only the opponent is ready, so Rematch can be
 * pressed. `waiting`: this player pressed. `starting`: both pressed, and the move to the new room is on its way.
 * `closed`: the window passed, or a Back to lobby ended it.
 */
export type RematchStatus =
	| { readonly kind: "pending" }
	| { readonly kind: "open"; readonly opponentReady: boolean; readonly ring: Ring }
	| { readonly kind: "waiting"; readonly ring: Ring }
	| { readonly kind: "starting" }
	| { readonly kind: "closed" }

/** Back to lobby is off while the move is on: the Room ignores a leave once both seats are ready, so the player would be moved without the screen. */
export const canLeave = (status: RematchStatus) => status.kind !== "starting"

/** `now` is epoch ms on this client's clock, like `rematch.deadline`. */
export const rematchStatus = (
	rematch: Rematch,
	you: Seat,
	room: RoomStatus,
	now: number,
): RematchStatus => {
	const { ready, deadline } = rematch
	const bothReady = ready.includes("A") && ready.includes("B")
	// A closed room wins over both seats ready: that is a new room that failed to start (a move shows as `room:moved`).
	// The deadline alone does not close the window while a move is retried after it.
	if (rematch.closed || room === "closed" || (!bothReady && deadline !== null && now >= deadline)) {
		return { kind: "closed" }
	}
	if (bothReady) {
		return { kind: "starting" }
	}
	if (deadline === null) {
		return { kind: "pending" }
	}
	const ring = reading(REMATCH_MS - (deadline - now), REMATCH_MS)
	return ready.includes(you)
		? { kind: "waiting", ring }
		: { kind: "open", opponentReady: ready.length > 0, ring }
}
