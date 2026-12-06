import { board, pointId, yOf } from "./board"
import type { Mode, PointId, Seat } from "./board"
import { fail, ok } from "./result"
import type { Result } from "./result"
import { damOn } from "./dam"
import { withPosition } from "./setup"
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
	// Normal stones only: kings slide (see kingSlides).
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
	const out: Array<Candidate> = []
	const go = (path: Array<PointId>, captured: Array<PointId>) => {
		const at = path.at(-1) ?? from
		const next = jumps(state, from, at, captured)
		if (captured.length > 0 && (next.length === 0 || !state.rules.mustContinueJump)) {
			out.push({ stone, path, captured })
		}
		for (const [jumped, landing] of next) {
			go([...path, landing], [...captured, jumped])
		}
	}
	go([from], [])
	return out
}

const steps = (state: GameState, from: PointId, stone: Stone): Array<Candidate> =>
	[...(board(state.rules.mode).neighbours.get(from)?.keys() ?? [])].flatMap((to) =>
		!state.board.has(to) && stepAllowed(state, from, to)
			? [{ stone, path: [from, to], captured: [] }]
			: [],
	)

/** The points a king reaches from `from` along each line, nearest first, ignoring who stands there. */
const rays = (mode: Mode, from: PointId) => {
	const links = board(mode).neighbours
	return [...(links.get(from) ?? [])].map(([next, beyond]) => {
		const ray = [next]
		let prev = next
		let at = beyond
		while (at) {
			ray.push(at)
			;[prev, at] = [at, links.get(prev)?.get(at) ?? null]
		}
		return ray
	})
}

/** A king slides over empty points only. `oddSteps` allows 1, 3, 5 or 7 points, `flying` any number. */
const slideAllowed = (state: GameState, points: number) =>
	state.rules.king === "flying" || points % 2 === 1

const kingSlides = (state: GameState, from: PointId, stone: Stone): Array<Candidate> =>
	rays(state.rules.mode, from).flatMap((ray) => {
		const free = ray.findIndex((id) => state.board.has(id))
		return ray
			.slice(0, free < 0 ? undefined : free)
			.filter((_, i) => slideAllowed(state, i + 1))
			.map((to) => ({ stone, path: [from, to], captured: [] }))
	})

const candidates = (state: GameState): Array<Candidate> => {
	const captures: Array<Candidate> = []
	const plain: Array<Candidate> = []
	for (const [from, stone] of state.board) {
		if (stone.seat !== state.turn) {
			continue
		}
		captures.push(...capturePaths(state, from, stone))
		plain.push(...(stone.king ? kingSlides(state, from, stone) : steps(state, from, stone)))
	}
	return state.rules.mustCapture && captures.length > 0 ? captures : [...captures, ...plain]
}

/** Whether the player to move has any capture, whatever the rules let them play. */
const hasCapture = (state: GameState) =>
	[...state.board].some(
		([from, stone]) => stone.seat === state.turn && capturePaths(state, from, stone).length > 0,
	)

export const legalTurns = (state: GameState): ReadonlyArray<Turn> =>
	candidates(state).map(({ path }) => ({ seat: state.turn, path }))

/**
 * Why a turn that is not legal is not. The reason order is fixed: not_your_turn, bad_path for fewer than 2 points,
 * not_your_stone (both checked in applyTurn), then bad_path, backward_step, king_step_count, must_capture,
 * must_continue_jump here. A king slide is bad_path when it passes or lands on an occupied point,
 * and king_step_count when it is clear but has the wrong number of points.
 */
const whyIllegal = (state: GameState, path: ReadonlyArray<PointId>): IllegalTurn["reason"] => {
	const [from, first] = path
	if (!from || !first) {
		return "bad_path"
	}
	if (state.board.get(from)?.king && path.length === 2) {
		const ray = rays(state.rules.mode, from).find((r) => r.includes(first))
		const points = ray ? ray.indexOf(first) + 1 : 0
		if (ray && !ray.slice(0, points).some((id) => state.board.has(id))) {
			return slideAllowed(state, points) ? "must_capture" : "king_step_count"
		}
	}
	if (board(state.rules.mode).neighbours.get(from)?.has(first)) {
		if (path.length !== 2 || state.board.has(first)) {
			return "bad_path"
		}
		if (!stepAllowed(state, from, first)) {
			return "backward_step"
		}
		return "must_capture" // a clean step is only refused when a capture exists
	}
	const taken: Array<PointId> = []
	let at = from
	for (const to of path.slice(1)) {
		const hop = jumps(state, from, at, taken).find(([, landing]) => landing === to)
		if (!hop) {
			return "bad_path"
		}
		taken.push(hop[0])
		at = to
	}
	return "must_continue_jump" // a clean jump path is only refused when it stops early
}

/** Where a seat's stones become kings: the apex, or any point on the opponent's back row. */
const isTarget = (rules: GameState["rules"], seat: Seat, id: PointId) => {
	if (rules.promotionTarget === "apex") {
		return id === pointId(2, seat === "A" ? 8 : 0)
	}
	const ys = board(rules.mode).points.map(yOf)
	return yOf(id) === (seat === "A" ? Math.max(...ys) : Math.min(...ys))
}

const play = (state: GameState, { stone, path, captured }: Candidate): TurnOutcome => {
	const last = path.at(-1)
	const promoted =
		state.rules.king !== "none" &&
		!stone.king &&
		last !== undefined &&
		isTarget(state.rules, state.turn, last)
	const stones = new Map(state.board)
	for (const id of [...path.slice(0, 1), ...captured]) {
		stones.delete(id)
	}
	for (const to of path.slice(-1)) {
		stones.set(to, promoted ? { ...stone, king: true } : stone)
	}
	// A missed capture is none taken, or a jump stopped with the same stone able to jump on.
	const missed =
		captured.length === 0
			? hasCapture(state)
			: last !== undefined && jumps(state, path[0] ?? last, last, captured).length > 0
	// Any turn clears the opponent's chance to claim, so pendingDam is only ever the mover's own miss.
	const left = [...stones.values()].filter((s) => s.seat === state.turn).length
	return {
		state: withPosition(
			{
				...state,
				board: stones,
				turn: other(state.turn),
				pendingDam:
					missed && damOn(state.rules)
						? { against: state.turn, count: Math.min(state.rules.damPenalty, left) }
						: null,
				quietMoves: captured.length > 0 ? 0 : state.quietMoves + 1,
				ply: state.ply + 1,
			},
			captured.length > 0,
		),
		captured,
		promoted,
		missedCapture: missed,
	}
}

export const applyTurn = (state: GameState, turn: Turn): Result<TurnOutcome, IllegalTurn> => {
	if (turn.seat !== state.turn) {
		return illegal("not_your_turn")
	}
	const start = turn.path[0]
	if (turn.path.length < 2) {
		return illegal("bad_path")
	}
	if (!start || state.board.get(start)?.seat !== turn.seat) {
		return illegal("not_your_stone")
	}
	const found = candidates(state).find(
		({ path }) => path.length === turn.path.length && path.every((id, i) => id === turn.path[i]),
	)
	if (!found) {
		return illegal(whyIllegal(state, turn.path))
	}
	return ok(play(state, found))
}
