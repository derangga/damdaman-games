import type {
	GameState,
	IllegalDam,
	IllegalTurn,
	PointId,
	PresetName,
	RulesConfig,
	Seat,
} from "@damdaman/engine"

// Phase 2 replaces these records with the types from packages/protocol.
export type MatchSetup = { rules: RulesConfig; preset: PresetName | "custom" }

export type PlayerCard = {
	userId: string
	name: string
	avatarUrl: string | null
	connected: boolean
}

export type MatchView = {
	seq: number
	roomId: string
	setup: MatchSetup
	seats: { A: PlayerCard; B: PlayerCard }
	you: Seat
	game: GameState
	turnDeadline: number // epoch ms, server time
	serverNow: number // lets the client work out its clock offset
	drawOffer: Seat | null
	status: "waiting" | "playing" | "ended" | "closed"
}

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

/** The Room's side of the match. Phase 2's socket layer folds `room:snapshot` and `game:turn_played` into these. */
export type MatchEvent =
	| { _tag: "snapshot"; view: MatchView }
	| { _tag: "played"; view: MatchView; step: AnimStep }
	| { _tag: "rejected"; error: Rejection }

/** The Room, or a stand-in for it. The store never touches the engine's apply functions. */
export type MatchSource = {
	/** Delivers every event, starting with a snapshot. Returns the unsubscribe. */
	subscribe: (onEvent: (event: MatchEvent) => void) => () => void
	submitTurn: (path: ReadonlyArray<PointId>) => void
	claimDam: (points: ReadonlyArray<PointId>) => void
}
