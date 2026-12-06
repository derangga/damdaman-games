import { pointId } from "@damdaman/engine"
import type { GameState, PointId } from "@damdaman/engine"

const xy = (id: PointId) => {
	const [x, y] = id.split(",").map(Number)
	return { x: x ?? 0, y: y ?? 0 }
}

/** How many edges of the path jump an opposing stone: the number on the Play button's badge. */
export const jumpCount = (game: GameState, path: ReadonlyArray<PointId>) => {
	let jumps = 0
	for (const [i, from] of path.slice(0, -1).entries()) {
		const to = path[i + 1]
		if (to === undefined) {
			break
		}
		const [a, b] = [xy(from), xy(to)]
		const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
		const jumped = Array.from({ length: Math.max(0, n - 1) }, (_, k) => {
			const at = { x: a.x + ((b.x - a.x) / n) * (k + 1), y: a.y + ((b.y - a.y) / n) * (k + 1) }
			return game.board.get(pointId(at.x, at.y))
		}).some((stone) => stone && stone.seat !== game.turn)
		if (jumped) {
			jumps++
		}
	}
	return jumps
}
