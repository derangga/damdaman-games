import type { PointId, Seat } from "@damdaman/engine"
import type { MatchSource } from "../match/types"

export type Guide = {
	readonly ring: PointId
	readonly arrow: readonly [PointId, PointId] | null
}

export type PlayerStep =
	| {
			readonly kind: "turn"
			readonly path: ReadonlyArray<PointId>
			readonly text: () => string
			readonly guide: Guide
	  }
	| {
			readonly kind: "refused"
			readonly path: readonly [PointId, PointId]
			readonly text: () => string
			readonly guide: Guide
	  }
	| { readonly kind: "dam"; readonly text: () => string; readonly guide: Guide }

export type ReplyStep =
	| { readonly kind: "reply"; readonly path: ReadonlyArray<PointId> }
	| { readonly kind: "replyDam"; readonly points: ReadonlyArray<PointId> }

export type Step = PlayerStep | ReplyStep

export type Lesson = {
	readonly title: () => string
	readonly stones: ReadonlyArray<{
		readonly point: PointId
		readonly seat: Seat
		readonly king: boolean
	}>
	readonly turn: Seat
	readonly steps: ReadonlyArray<Step>
	readonly done: () => string
}

export type Progress = {
	readonly step: PlayerStep | null
	readonly hint: boolean
}

export type TutorialSource = MatchSource & {
	readonly progress: (listener: (progress: Progress) => void) => () => void
}
