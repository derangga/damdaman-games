import type { Seat } from "./board"
import { positionKey } from "./setup"
import type { GameState } from "./setup"
import { legalTurns } from "./turns"

export type Outcome =
	| { kind: "ongoing" }
	| { kind: "win"; winner: Seat; reason: "no_stones" | "no_moves" }
	| { kind: "draw"; reason: "quiet_moves" | "repetition" }

const other = (seat: Seat): Seat => (seat === "A" ? "B" : "A")

/**
 * Wins first, then draws. Both seats are checked for no stones: after a DAM claim the player to move may be the winner.
 * While a DAM claim is pending, neither draw fires: the claim counts as a capture and may reset the count.
 */
export const outcome = (state: GameState): Outcome => {
	const has = (seat: Seat) => [...state.board.values()].some((s) => s.seat === seat)
	for (const loser of ["A", "B"] as const) {
		if (!has(loser)) {
			return { kind: "win", winner: other(loser), reason: "no_stones" }
		}
	}
	if (legalTurns(state).length === 0) {
		return { kind: "win", winner: other(state.turn), reason: "no_moves" }
	}
	if (state.pendingDam) {
		return { kind: "ongoing" }
	}
	if (state.quietMoves >= state.rules.drawAfterQuietMoves) {
		return { kind: "draw", reason: "quiet_moves" }
	}
	if ((state.positions.get(positionKey(state)) ?? 0) >= 3) {
		return { kind: "draw", reason: "repetition" }
	}
	return { kind: "ongoing" }
}
