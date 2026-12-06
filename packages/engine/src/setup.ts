import { board, yOf } from "./board"
import type { Mode, PointId, Seat } from "./board"

export type PresetName = "klasik" | "wajib-makan" | "raja-terbang"

export type RulesConfig = {
	mode: Mode
	backwardMove: boolean
	mustCapture: boolean
	damPenalty: 0 | 1 | 2 | 3
	mustContinueJump: boolean
	king: "oddSteps" | "flying" | "none"
	promotionTarget: "apex" | "farRow"
	drawAfterQuietMoves: number
}

export type Stone = { seat: Seat; king: boolean }

export type GameState = {
	rules: RulesConfig
	board: ReadonlyMap<PointId, Stone> // empty points are absent
	turn: Seat
	pendingDam: { against: Seat; count: number } | null
	quietMoves: number // turns since the last capture or DAM
	positions: ReadonlyMap<string, number> // position key to times seen
	ply: number // turns played
}

const defaults = (mode: Mode): RulesConfig => ({
	mode,
	backwardMove: false,
	mustCapture: false,
	damPenalty: 3,
	mustContinueJump: true,
	king: "oddSteps",
	promotionTarget: mode === 16 ? "apex" : "farRow",
	drawAfterQuietMoves: 100,
})

/** Fills every option the caller left out. The 10-stone board has no apex, so it always promotes on the far row. */
export const customRules = (options: Partial<RulesConfig> = {}): RulesConfig => {
	const mode = options.mode ?? 16
	const rules = { ...defaults(mode), ...options, mode }
	return mode === 10 ? { ...rules, promotionTarget: "farRow" } : rules
}

const PRESET_CHANGES: Record<PresetName, Partial<RulesConfig>> = {
	klasik: {},
	"wajib-makan": { mustCapture: true },
	"raja-terbang": { king: "flying", backwardMove: true },
}

export const presetRules = (name: PresetName, mode: Mode): RulesConfig =>
	customRules({ ...PRESET_CHANGES[name], mode })

/** Equal for equal stones (point, seat, king) with the same player to move. Ignores pendingDam, ply, quietMoves and positions. */
export const positionKey = (state: GameState) =>
	`${[...state.board]
		.map(([id, s]) => `${id}:${s.seat}${s.king ? ":K" : ""}`)
		.sort()
		.join(",")}|${state.turn}`

/** Counts the state's position once more. `reset` drops the earlier ones: a capture or DAM removal means they cannot recur. */
export const withPosition = (state: GameState, reset: boolean): GameState => {
	const positions = new Map(reset ? [] : state.positions)
	const key = positionKey(state)
	return { ...state, positions: positions.set(key, (positions.get(key) ?? 0) + 1) }
}

/** A fills the rows above y = 4, B the rows below it. Row y = 4 starts empty. */
export const initialState = (rules: RulesConfig, first: Seat): GameState => {
	const stones = new Map<PointId, Stone>()
	for (const id of board(rules.mode).points) {
		const y = yOf(id)
		if (y !== 4) {
			stones.set(id, { seat: y < 4 ? "A" : "B", king: false })
		}
	}
	return withPosition(
		{
			rules,
			board: stones,
			turn: first,
			pendingDam: null,
			quietMoves: 0,
			positions: new Map(),
			ply: 0,
		},
		true,
	)
}
