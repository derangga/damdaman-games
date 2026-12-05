import { applyTurn, customRules, initialState, legalTurns } from "../src/index"
import type { GameState, PointId, RulesConfig, Seat, Turn } from "../src/index"

export const id = (s: string) => s as PointId
export const path = (...s: string[]) => s.map(id)

/** A hand-built position: the stones of each seat, `turn` to move. A point written with a trailing `*` holds a king. */
export const position = (
	stones: { A?: string[]; B?: string[] },
	options: Partial<RulesConfig> = {},
	turn: Seat = "A",
): GameState => ({
	...initialState(customRules(options), turn),
	board: new Map(
		(["A", "B"] as const).flatMap((seat) =>
			(stones[seat] ?? []).map(
				(p) => [id(p.replace("*", "")), { seat, king: p.endsWith("*") }] as const,
			),
		),
	),
})

export const has = (state: GameState, ...p: string[]) =>
	legalTurns(state).some((t) => t.path.join(" ") === p.join(" "))
export const turnOf = (seat: Seat, ...p: string[]): Turn => ({ seat, path: path(...p) })
export const reason = (state: GameState, turn: Turn) => {
	const r = applyTurn(state, turn)
	return r.ok ? "ok" : r.error.reason
}
