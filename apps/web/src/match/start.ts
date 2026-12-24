import { RoomId, START_SECONDS } from "@damdaman/protocol"
import type { Mode, PlayerCard, PresetName, UserStatus } from "@damdaman/protocol"
import { Schema } from "effect"
import type { Connection, MatchView } from "./types"

/** How this browser came to a match. Null after a reload, or for a rematch. */
type Queue = { readonly mode: Mode; readonly preset: PresetName }
export type Origin = ({ readonly kind: "queue" } & Queue) | { readonly kind: "invite" }

export type Found = {
	readonly roomId: RoomId
	readonly opponent: PlayerCard
	readonly origin: Origin | null
	/** Epoch ms on this client's clock. */
	readonly at: number
}

/** The furthest this browser saw the room get. */
export const Joined = Schema.Struct({
	roomId: RoomId,
	seen: Schema.Literals(["waiting", "playing"]),
})
export type Joined = typeof Joined.Type

export type StartPhase =
	| "waiting-them"
	| "waiting-you"
	| "requeue"
	| "no-show-friend"
	/** This browser does not know how the match started, so the player chooses. */
	| "no-show"
	| "cannot-connect"

const NO_SHOW = { queue: "requeue", invite: "no-show-friend" } as const

export const START_MS = START_SECONDS * 1000
const COUNTDOWN_AFTER_MS = 5000

export const nextJoined = (joined: Joined | null, view: MatchView): Joined | null => {
	if (view.status !== "waiting" && view.status !== "playing") {
		return joined
	}
	return joined?.roomId === view.roomId && joined.seen === view.status
		? joined
		: { roomId: view.roomId, seen: view.status }
}

/** Null once the match has started: the board and the result take over. */
export const startPhase = (now: {
	readonly roomId: RoomId
	readonly view: MatchView | null
	readonly joined: Joined | null
	readonly found: Found | null
	readonly connection: Connection
	/** `START_MS` has passed since the match was found. */
	readonly late: boolean
}): StartPhase | null => {
	const view = now.view?.roomId === now.roomId ? now.view : null
	const found = now.found?.roomId === now.roomId ? now.found : null
	const seen = now.joined?.roomId === now.roomId ? now.joined.seen : null
	if (view === null || view.status === "waiting") {
		if (now.connection.kind === "closed") {
			// Another tab took the seat, or the player has none: the match screen says which.
			return now.connection.why === "lost" && (found !== null || view !== null)
				? "cannot-connect"
				: null
		}
		if (view !== null) {
			return now.connection.kind === "live" ? "waiting-them" : "waiting-you"
		}
		if (found === null) {
			return null
		}
		return now.late ? "cannot-connect" : "waiting-you"
	}
	if (view.status === "playing" || view.game.ply > 0 || seen === "playing") {
		return null
	}
	if (seen === "waiting") {
		return found?.origin ? NO_SHOW[found.origin.kind] : "no-show"
	}
	// The Room closes a match that never started, so a first look at a closed one means this player came too late.
	return found === null ? null : "cannot-connect"
}

/** Null for the first seconds: most waits end before a countdown would help. */
export const joinSecondsLeft = (startedAt: number, serverNow: number): number | null => {
	const waited = serverNow - startedAt
	return waited < COUNTDOWN_AFTER_MS ? null : Math.max(0, Math.ceil((START_MS - waited) / 1000))
}

export type Requeue = Queue & {
	/** Who did not join. Null when it was this player. */
	readonly missed: string | null
	readonly step: "pending" | "sent" | "queued"
}

/** The Room frees the player a moment after the match is cancelled, so the join waits for `idle`. */
export const nextRequeue = (
	requeue: Requeue,
	status: UserStatus,
	live: boolean,
): Requeue | null => {
	// The player invited a friend instead.
	if (status === "inviting") {
		return null
	}
	if (requeue.step === "queued") {
		return status === "queued" ? requeue : null
	}
	if (status === "queued") {
		return { ...requeue, step: "queued" }
	}
	if (requeue.step === "sent") {
		// Two status changes can arrive as one, so the next match can show without `queued` before it.
		if (status === "in_match") {
			return null
		}
		// A frame on a dropped socket is lost.
		return live ? requeue : { ...requeue, step: "pending" }
	}
	return live && status === "idle" ? { ...requeue, step: "sent" } : requeue
}
