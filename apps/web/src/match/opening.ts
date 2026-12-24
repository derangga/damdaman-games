import { OPENING_MS } from "@damdaman/protocol"
import type { RoomId } from "@damdaman/protocol"
import type { StartPhase } from "./start"
import type { MatchView } from "./types"

/** The one opening scene that is due. In memory only, so a reload cannot replay it. */
export type Scene =
	| { readonly kind: "room"; readonly roomId: RoomId }
	| { readonly kind: "computer" }

export type Stage = "enter" | "waiting" | "clash" | "done"

export const ENTER_MS = 440
const COMPUTER_MS = 2600
export const CLASH_MS = { room: OPENING_MS - ENTER_MS, computer: COMPUTER_MS - ENTER_MS }
/** Where `clash` begins on the designed time line. `opening.css` counts its delays from here. */
export const CLASH_FROM = { room: 620, computer: ENTER_MS }
export const HIT_AT = 860
/** The computer's first move waits for the scene to go and the board to settle. */
export const COMPUTER_FIRST_MOVE_MS = COMPUTER_MS + 500

/** The server sends `match:found` again to a socket that reopens, so a player who was already in the room gets no scene. */
export const sceneDue = (
	found: { readonly roomId: RoomId },
	location: { readonly pathname: string; readonly search: string },
	joined: { readonly roomId: RoomId } | null,
): Scene | null =>
	joined?.roomId === found.roomId ||
	(location.pathname === "/match" &&
		new URLSearchParams(location.search).get("room") === found.roomId)
		? null
		: { kind: "room", roomId: found.roomId }

export const sceneMatches = (scene: Scene | null, room: RoomId | null, solo: boolean): boolean =>
	scene !== null && (scene.kind === "room" ? scene.roomId === room : solo)

export const openingStage = (now: {
	/** `ENTER_MS` has passed. */
	readonly entered: boolean
	/** The clash has played to its end. */
	readonly over: boolean
	readonly phase: StartPhase | null
	readonly status: MatchView["status"] | null
	/** Another tab holds the match. */
	readonly elsewhere: boolean
}): Stage => {
	const waits = now.phase === "waiting-them" || now.phase === "waiting-you"
	// A match that will not start has its own screen, which must show at once.
	if (now.elsewhere || (now.phase !== null && !waits)) {
		return "done"
	}
	if (!now.entered) {
		return "enter"
	}
	if (now.status === "playing") {
		return now.over ? "done" : "clash"
	}
	return waits ? "waiting" : "done"
}
