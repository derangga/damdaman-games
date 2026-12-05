import { board, yOf } from "./board"
import type { PointId, Seat } from "./board"
import { fail, ok } from "./result"
import type { Result } from "./result"
import type { GameState, Stone } from "./setup"

export type Turn = { seat: Seat; path: ReadonlyArray<PointId> } // 2 or more points

export type IllegalTurn = {
	reason:
		| "not_your_turn"
		| "not_your_stone"
		| "bad_path"
		| "must_capture"
		| "must_continue_jump"
		| "backward_step"
		| "king_step_count"
}

export type TurnOutcome = {
	state: GameState
	captured: ReadonlyArray<PointId>
	promoted: boolean
	missedCapture: boolean
}

/** One legal turn: the stone's path and the points it jumped, in order. */
type Candidate = { stone: Stone; path: ReadonlyArray<PointId>; captured: ReadonlyArray<PointId> }

const other = (seat: Seat): Seat => (seat === "A" ? "B" : "A")
const illegal = (reason: IllegalTurn["reason"]) => fail({ reason })

/** Seat A starts at the top, so its forward is increasing y. Sideways is always allowed. */
const stepAllowed = (state: GameState, from: PointId, to: PointId) => {
	// #21: kings move by their own rule, not this one.
	const forward = (yOf(to) - yOf(from)) * (state.turn === "A" ? 1 : -1)
	return state.rules.backwardMove || forward >= 0
}

/**
 * Every capture the stone on `from` can make while standing on `at`, as [jumped, landing].
 * The stone has left `from`, and the points in `taken` are already jumped, so both count as empty.
 */
const jumps = (state: GameState, from: PointId, at: PointId, taken: ReadonlyArray<PointId>) => {
	const stoneAt = (id: PointId) =>
		id === from || taken.includes(id) ? undefined : state.board.get(id)
	const out: Array<[PointId, PointId]> = []
	for (const [next, beyond] of board(state.rules.mode).neighbours.get(at) ?? []) {
		if (beyond && stoneAt(next)?.seat === other(state.turn) && !stoneAt(beyond)) {
			out.push([next, beyond])
		}
	}
	return out
}

/** Every jump path for the stone on `from`. A stone that can still jump must go on unless `mustContinueJump` is false. */
const capturePaths = (state: GameState, from: PointId, stone: Stone) => {
	const out: Candidate[] = []
	const go = (path: PointId[], captured: PointId[]) => {
		const at = path[path.length - 1] ?? from
		const next = jumps(state, from, at, captured)
		if (captured.length > 0 && (next.length === 0 || !state.rules.mustContinueJump)) {
			out.push({ stone, path, captured })
		}
		for (const [jumped, landing] of next) go([...path, landing], [...captured, jumped])
	}
	go([from], [])
	return out
}

const steps = (state: GameState, from: PointId, stone: Stone): Candidate[] =>
	[...(board(state.rules.mode).neighbours.get(from)?.keys() ?? [])]
		.filter((to) => !state.board.has(to) && stepAllowed(state, from, to))
		.map((to) => ({ stone, path: [from, to], captured: [] }))

const candidates = (state: GameState): Candidate[] => {
	const captures: Candidate[] = []
	const plain: Candidate[] = []
	for (const [from, stone] of state.board) {
		if (stone.seat !== state.turn) continue
		captures.push(...capturePaths(state, from, stone))
		plain.push(...steps(state, from, stone))
	}
	return state.rules.mustCapture && captures.length > 0 ? captures : [...captures, ...plain]
}

export const legalTurns = (state: GameState): ReadonlyArray<Turn> =>
	candidates(state).map(({ path }) => ({ seat: state.turn, path }))

/**
 * Why a turn that is not legal is not. The reason order is fixed: not_your_turn, bad_path for fewer than 2 points,
 * not_your_stone (both checked in applyTurn), then bad_path, backward_step, must_capture, must_continue_jump here.
 */
const whyIllegal = (state: GameState, path: ReadonlyArray<PointId>): IllegalTurn["reason"] => {
	const [from, first] = path
	if (!from || !first) return "bad_path"
	if (board(state.rules.mode).neighbours.get(from)?.has(first)) {
		if (path.length !== 2 || state.board.has(first)) return "bad_path"
		if (!stepAllowed(state, from, first)) return "backward_step"
		return "must_capture" // a clean step is only refused when a capture exists
	}
	const taken: PointId[] = []
	let at = from
	for (const to of path.slice(1)) {
		const hop = jumps(state, from, at, taken).find(([, landing]) => landing === to)
		if (!hop) return "bad_path"
		taken.push(hop[0])
		at = to
	}
	return "must_continue_jump" // a clean jump path is only refused when it stops early
}

const play = (state: GameState, { stone, path, captured }: Candidate): TurnOutcome => {
	const stones = new Map(state.board)
	for (const id of [...path.slice(0, 1), ...captured]) stones.delete(id)
	for (const to of path.slice(-1)) stones.set(to, stone)
	return {
		state: {
			...state,
			board: stones,
			turn: other(state.turn),
			// #22: clear or set pendingDam here.
			quietMoves: captured.length > 0 ? 0 : state.quietMoves + 1,
			// #23: record the new position in `positions`.
			ply: state.ply + 1,
		},
		captured,
		promoted: false, // #21
		missedCapture: false, // #22
	}
}

export const applyTurn = (state: GameState, turn: Turn): Result<TurnOutcome, IllegalTurn> => {
	if (turn.seat !== state.turn) return illegal("not_your_turn")
	const start = turn.path[0]
	if (turn.path.length < 2) return illegal("bad_path")
	if (!start || state.board.get(start)?.seat !== turn.seat) return illegal("not_your_stone")
	const found = candidates(state).find(
		({ path }) => path.length === turn.path.length && path.every((id, i) => id === turn.path[i]),
	)
	if (!found) return illegal(whyIllegal(state, turn.path))
	return ok(play(state, found))
}
