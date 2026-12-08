import type { PointId, Seat } from "@damdaman/engine"
import type { MatchSource } from "../match/types"

/** What the guide layer draws: a ring on one point, and an arrow between two points or none. */
export type Guide = {
	readonly ring: PointId
	readonly arrow: readonly [PointId, PointId] | null
}

/** What the player does in one step. `text` is the card's message. */
export type PlayerStep =
	/** A turn the player must play: exactly `path`. */
	| {
			readonly kind: "turn"
			readonly path: ReadonlyArray<PointId>
			readonly text: () => string
			readonly guide: Guide
	  }
	/** A step the engine refuses, such as a backward step. The step ends when the source has sent the rejection. */
	| {
			readonly kind: "refused"
			readonly path: readonly [PointId, PointId]
			readonly text: () => string
			readonly guide: Guide
	  }
	/** A DAM claim. Any opponent stones count, as many as the engine asks for. */
	| { readonly kind: "dam"; readonly text: () => string; readonly guide: Guide }

/** The opponent's scripted turn or DAM claim, played about 600 ms after the player's step. */
export type ReplyStep =
	| { readonly kind: "reply"; readonly path: ReadonlyArray<PointId> }
	| { readonly kind: "replyDam"; readonly points: ReadonlyArray<PointId> }

export type Step = PlayerStep | ReplyStep

/** A lesson on the Klasik 16-stone rules. The player is seat A, at the bottom. */
export type Lesson = {
	readonly title: () => string
	readonly stones: ReadonlyArray<{
		readonly point: PointId
		readonly seat: Seat
		readonly king: boolean
	}>
	/** The seat to move first. */
	readonly turn: Seat
	readonly steps: ReadonlyArray<Step>
	/** The card's message once the last step is played. */
	readonly done: () => string
}

/** Where the lesson is. `step` is the player step the card shows, or null once the lesson is done. */
export type Progress = {
	readonly step: PlayerStep | null
	/** The player played a legal move that is not the scripted one. Cleared by the next scripted step. */
	readonly hint: boolean
}

/** A `MatchSource` that also reports the lesson's progress. `progress` calls the listener at once, then on each change. */
export type TutorialSource = MatchSource & {
	readonly progress: (listener: (progress: Progress) => void) => () => void
}
