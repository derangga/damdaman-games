import type { PointId, Seat } from "./board"
import { fail, ok } from "./result"
import type { Result } from "./result"
import { withPosition } from "./setup"
import type { GameState, RulesConfig } from "./setup"

export type IllegalDam = {
	reason: "no_pending_dam" | "wrong_count" | "not_opponent_stone"
}

/** DAM needs a penalty to hand out, and a capture that is optional to miss. */
export const damOn = (rules: RulesConfig) => rules.damPenalty > 0 && !rules.mustCapture

/**
 * The player to move removes the stones of the player who missed a capture, before their own move.
 * The reason order is fixed: no_pending_dam (nothing pending, `seat` is not the player to move, or the miss is `seat`'s own),
 * wrong_count (`points` has a repeat or is not exactly `count` points), then not_opponent_stone.
 */
export const claimDam = (
	state: GameState,
	seat: Seat,
	points: ReadonlyArray<PointId>,
): Result<GameState, IllegalDam> => {
	const dam = state.pendingDam
	if (!dam || seat !== state.turn || dam.against === seat) {
		return fail({ reason: "no_pending_dam" })
	}
	if (new Set(points).size !== points.length || points.length !== dam.count) {
		return fail({ reason: "wrong_count" })
	}
	if (points.some((id) => state.board.get(id)?.seat !== dam.against)) {
		return fail({ reason: "not_opponent_stone" })
	}
	const stones = new Map(state.board)
	for (const id of points) {
		stones.delete(id)
	}
	return ok(withPosition({ ...state, board: stones, pendingDam: null, quietMoves: 0 }, true))
}
