import { applyTurn, board, claimDam, legalTurns, yOf } from "@damdaman/engine"
import type { GameState, PointId, Seat, Stone, Turn } from "@damdaman/engine"

export type Level = "easy" | "medium" | "hard"

export const levels: ReadonlyArray<Level> = ["easy", "medium", "hard"]

type Random = () => number

const pick = <T>(items: ReadonlyArray<T>, random: Random): T | undefined =>
	items[Math.floor(random() * items.length)]

type Played = { turn: Turn; state: GameState; captured: number }

const played = (state: GameState): Array<Played> =>
	legalTurns(state).flatMap((turn) => {
		const result = applyTurn(state, turn)
		return result.ok
			? [{ turn, state: result.value.state, captured: result.value.captured.length }]
			: []
	})

const longest = (items: ReadonlyArray<Played>) => {
	const most = Math.max(0, ...items.map(({ captured }) => captured))
	return items.filter(({ captured }) => captured === most)
}

export const easyTurn = (state: GameState, random: Random): Turn | undefined =>
	pick(longest(played(state)), random)?.turn

/** Medium misses some captures on purpose, so the player can call DAM. */
const MISS_SHARE = 0.2

export const mediumTurn = (state: GameState, random: Random): Turn | undefined => {
	const all = played(state)
	if (all.some(({ captured }) => captured > 0) && random() < MISS_SHARE) {
		const steps = all.filter(({ captured }) => captured === 0)
		if (steps.length > 0) {
			return pick(steps, random)?.turn
		}
	}
	const safe = all.filter(
		({ state: after }) => !after.pendingDam && !played(after).some(({ captured }) => captured > 0),
	)
	return pick(longest(safe.length > 0 ? safe : all), random)?.turn
}

// Every score is a whole number, so two equal turns score the same and `random` can break the tie.
const STONE = 10
const KING = 30
const WIN = 100_000
const DEPTH = 4

type Search = { seat: Seat; top: number }

const worth = ({ top }: Search, point: PointId, stone: Stone) =>
	stone.king ? KING : STONE + (stone.seat === "A" ? yOf(point) : top - yOf(point))

const material = (search: Search, state: GameState) => {
	let score = 0
	for (const [point, stone] of state.board) {
		score += (stone.seat === search.seat ? 1 : -1) * worth(search, point, stone)
	}
	return score
}

const searchFor = (state: GameState): Search => ({
	seat: state.turn,
	top: Math.max(...board(state.rules.mode).points.map(yOf)),
})

const bestDamStones = (search: Search, state: GameState, against: Seat, count: number) =>
	[...state.board]
		.filter(([, stone]) => stone.seat === against)
		.sort(([a, x], [b, y]) => worth(search, b, y) - worth(search, a, x))
		.slice(0, count)
		.map(([point]) => point)

const settle = (search: Search, state: GameState): GameState => {
	const dam = state.pendingDam
	if (!dam) {
		return state
	}
	const points = bestDamStones(search, state, dam.against, dam.count)
	const claimed = claimDam(state, state.turn, points)
	return claimed.ok ? claimed.value : state
}

/** Captures are tried first, so alpha-beta cuts more. */
const alphaBeta = (
	search: Search,
	input: GameState,
	depth: number,
	alphaIn: number,
	betaIn: number,
): number => {
	const state = settle(search, input)
	if (depth === 0) {
		return material(search, state)
	}
	const maximising = state.turn === search.seat
	const children = played(state).sort((a, b) => b.captured - a.captured)
	if (children.length === 0) {
		// A sooner end weighs more, so the bot wins fast and loses late.
		return (maximising ? -1 : 1) * (WIN + depth)
	}
	let alpha = alphaIn
	let beta = betaIn
	let best = maximising ? -Infinity : Infinity
	for (const child of children) {
		const score = alphaBeta(search, child.state, depth - 1, alpha, beta)
		if (maximising) {
			best = Math.max(best, score)
			alpha = Math.max(alpha, score)
		} else {
			best = Math.min(best, score)
			beta = Math.min(beta, score)
		}
		if (alpha >= beta) {
			break
		}
	}
	return best
}

export const hardTurn = (state: GameState, random: Random): Turn | undefined => {
	const search = searchFor(state)
	let best = -Infinity
	let ties: Array<Turn> = []
	for (const child of played(state).sort((a, b) => b.captured - a.captured)) {
		// Scores are whole numbers, so a window just under `best` still gives equal turns their exact score.
		const score = alphaBeta(search, child.state, DEPTH - 1, best - 1, Infinity)
		if (score > best) {
			best = score
			ties = [child.turn]
		} else if (score === best) {
			ties.push(child.turn)
		}
	}
	return pick(ties, random)
}

const turnFor: Record<Level, (state: GameState, random: Random) => Turn | undefined> = {
	easy: easyTurn,
	medium: mediumTurn,
	hard: hardTurn,
}

export const chooseTurn = (level: Level, state: GameState, random: Random): Turn | undefined =>
	turnFor[level](state, random)

// Hard must take the stones its search assumes it takes (`bestDamStones`).
export const chooseDam = (
	state: GameState,
	random: Random,
	level: Level,
): ReadonlyArray<PointId> => {
	const dam = state.pendingDam
	if (!dam) {
		return []
	}
	if (level === "hard") {
		return bestDamStones(searchFor(state), state, dam.against, dam.count)
	}
	return [...state.board]
		.flatMap(([point, stone]) => (stone.seat === dam.against ? [{ point, key: random() }] : []))
		.sort((a, b) => a.key - b.key)
		.slice(0, dam.count)
		.map(({ point }) => point)
}
