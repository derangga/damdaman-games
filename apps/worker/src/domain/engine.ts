import { applyTurn, claimDam } from "@damdaman/engine"
import type { GameState, PointId, Seat, Turn, TurnOutcome } from "@damdaman/engine"
import { IllegalDam, IllegalTurn } from "@damdaman/protocol"
import { Effect } from "effect"

/** The engine returns rule errors as values. A throw is a bug, and `Effect.suspend` turns it into a defect. */
export const applyTurnE = (state: GameState, turn: Turn): Effect.Effect<TurnOutcome, IllegalTurn> =>
	Effect.suspend(() => {
		const result = applyTurn(state, turn)
		return result.ok ? Effect.succeed(result.value) : Effect.fail(new IllegalTurn(result.error))
	})

export const claimDamE = (
	state: GameState,
	seat: Seat,
	points: ReadonlyArray<PointId>,
): Effect.Effect<GameState, IllegalDam> =>
	Effect.suspend(() => {
		const result = claimDam(state, seat, points)
		return result.ok ? Effect.succeed(result.value) : Effect.fail(new IllegalDam(result.error))
	})
