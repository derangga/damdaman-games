import type { GameState, Seat } from "@damdaman/engine"
import { m } from "../paraglide/messages.js"
import type { AnimStep } from "./types"

export type MoveEntry = {
	readonly n: number
	readonly seat: Seat
	readonly text: string
	readonly missed: boolean
}

/** `game` is the state after the step. */
export const moveEntry = (n: number, step: AnimStep, game: GameState): MoveEntry =>
	step.kind === "turn"
		? {
				n,
				seat: step.seat,
				text: `${step.path[0]} → ${step.path.at(-1)}`,
				missed: game.pendingDam?.against === step.seat,
			}
		: { n, seat: step.seat, text: m.moves_dam_took({ count: step.points.length }), missed: false }

export const recentMoves = (moves: ReadonlyArray<MoveEntry>, limit = 12) =>
	moves.slice(-limit).reverse()
