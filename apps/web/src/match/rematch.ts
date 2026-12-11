import type { Seat } from "@damdaman/engine"
import type { RoomStatus } from "@damdaman/protocol"
import { reading } from "./clock"
import type { Rematch } from "./store"

/** Must match `REMATCH_SECONDS` in the Worker. */
export const REMATCH_MS = 15_000

type Ring = ReturnType<typeof reading>

export type RematchStatus =
	| { readonly kind: "pending" }
	| { readonly kind: "open"; readonly opponentReady: boolean; readonly ring: Ring }
	| { readonly kind: "waiting"; readonly ring: Ring }
	| { readonly kind: "starting" }
	| { readonly kind: "closed" }

/** The Room ignores a leave once both seats are ready, so leaving then would still move the player to the new room. */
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
	const ring = reading(deadline - now, REMATCH_MS, 5000)
	return ready.includes(you)
		? { kind: "waiting", ring }
		: { kind: "open", opponentReady: ready.length > 0, ring }
}
