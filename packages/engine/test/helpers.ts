import { applyTurn, customRules, initialState, legalTurns, positionKey } from "../src/index"
import type { GameState, PointId, RulesConfig, Seat, Turn } from "../src/index"

export const id = (s: string) => s as PointId
export const path = (...s: Array<string>) => s.map(id)

/** A hand-built position: the stones of each seat, `turn` to move. A point written with a trailing `*` holds a king. */
export const position = (
	stones: { A?: Array<string>; B?: Array<string> },
	options: Partial<RulesConfig> = {},
	turn: Seat = "A",
): GameState => {
	const state = {
		...initialState(customRules(options), turn),
		board: new Map(
			(["A", "B"] as const).flatMap((seat) =>
				(stones[seat] ?? []).map(
					(p) => [id(p.replace("*", "")), { seat, king: p.endsWith("*") }] as const,
				),
			),
		),
	}
	return { ...state, positions: new Map([[positionKey(state), 1]]) }
}

export const has = (state: GameState, ...p: Array<string>) =>
	legalTurns(state).some((t) => t.path.join(" ") === p.join(" "))
export const turnOf = (seat: Seat, ...p: Array<string>): Turn => ({ seat, path: path(...p) })
export const reason = (state: GameState, turn: Turn) => {
	const r = applyTurn(state, turn)
	return r.ok ? "ok" : r.error.reason
}
