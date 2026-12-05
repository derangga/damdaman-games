import type { GameState, PointId } from "@damdaman/engine"

const xy = (id: PointId) => {
	const [x, y] = id.split(",").map(Number)
	return { x: x ?? 0, y: y ?? 0 }
}

/** How many edges of the path jump an opposing stone: the number on the Play button's badge. */
export const jumpCount = (game: GameState, path: ReadonlyArray<PointId>) => {
	let jumps = 0
	for (let i = 0; i + 1 < path.length; i++) {
		const [a, b] = [xy(path[i]!), xy(path[i + 1]!)]
		const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
		const jumped = Array.from({ length: Math.max(0, n - 1) }, (_, k) => {
			const at = { x: a.x + ((b.x - a.x) / n) * (k + 1), y: a.y + ((b.y - a.y) / n) * (k + 1) }
			return game.board.get(`${at.x},${at.y}` as PointId)
		}).some((stone) => stone && stone.seat !== game.turn)
		if (jumped) jumps++
	}
	return jumps
}
