import { applyTurn, legalTurns } from "@damdaman/engine"
import type { GameState, PointId, Turn } from "@damdaman/engine"

/** The easy level: no look-ahead, just greed for captures. */
const pick = <T>(items: ReadonlyArray<T>, random: () => number): T | undefined =>
	items[Math.floor(random() * items.length)]

/** The longest capture when one exists, else any legal turn. Ties go to `random`. Undefined when no turn is legal. */
export const chooseTurn = (state: GameState, random: () => number): Turn | undefined => {
	const turns = legalTurns(state).map((turn) => {
		const result = applyTurn(state, turn)
		return { turn, captured: result.ok ? result.value.captured.length : 0 }
	})
	const most = Math.max(0, ...turns.map(({ captured }) => captured))
	return pick(
		turns.filter(({ captured }) => captured === most),
		random,
	)?.turn
}

/** The stones to remove for a pending DAM: `count` of the opponent's, at random. Empty when none is pending. */
export const chooseDam = (state: GameState, random: () => number): ReadonlyArray<PointId> => {
	const dam = state.pendingDam
	if (!dam) {
		return []
	}
	return [...state.board]
		.flatMap(([point, stone]) => (stone.seat === dam.against ? [{ point, key: random() }] : []))
		.sort((a, b) => a.key - b.key)
		.slice(0, dam.count)
		.map(({ point }) => point)
}
