import type { GameState, Seat } from "@damdaman/engine"
import { m } from "../paraglide/messages.js"
import type { AnimStep } from "./types"

/** One line of the move list. */
export type MoveEntry = {
	readonly n: number
	readonly seat: Seat
	/** "3,3 → 3,4", or the DAM claim. */
	readonly text: string
	/** The mover passed up a capture, so the other seat may claim DAM. */
	readonly missed: boolean
}

/** The line for a step. `game` is the state after it: the missed capture is the DAM it left pending against the mover. */
export const moveEntry = (n: number, step: AnimStep, game: GameState): MoveEntry =>
	step.kind === "turn"
		? {
				n,
				seat: step.seat,
				text: `${step.path[0]} → ${step.path.at(-1)}`,
				missed: game.pendingDam?.against === step.seat,
			}
		: { n, seat: step.seat, text: m.moves_dam_took({ count: step.points.length }), missed: false }

/** The last `limit` moves, newest first. */
export const recentMoves = (moves: ReadonlyArray<MoveEntry>, limit = 12) =>
	moves.slice(-limit).reverse()
