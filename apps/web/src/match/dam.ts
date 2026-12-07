import type { GameState, PointId } from "@damdaman/engine"

/** The stones the player to move may remove: those of the seat that missed a capture. */
export const damCandidates = (game: GameState): ReadonlyArray<PointId> => {
	const against = game.pendingDam?.against
	return [...game.board].flatMap(([point, stone]) => (stone.seat === against ? [point] : []))
}

/**
 * A tap while picking: an opponent stone is added, a stone already picked is dropped, and anything else is ignored.
 * `done` is true once the picks reach `count`, which is when the claim goes out.
 */
export const pickDam = (
	picked: ReadonlyArray<PointId>,
	point: PointId,
	candidates: ReadonlyArray<PointId>,
	count: number,
) => {
	const next = toggle(picked, point, candidates, count)
	return { picked: next, done: next.length === count }
}

const toggle = (
	picked: ReadonlyArray<PointId>,
	point: PointId,
	candidates: ReadonlyArray<PointId>,
	count: number,
): ReadonlyArray<PointId> => {
	if (picked.includes(point)) {
		return picked.filter((p) => p !== point)
	}
	if (candidates.includes(point) && picked.length < count) {
		return [...picked, point]
	}
	return picked
}
