export type Mode = 10 | 16
export type Seat = "A" | "B"
export type PointId = string & { readonly __brand: "PointId" }

// The brand's one constructor. Every other PointId comes from here or from a board.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
export const pointId = (x: number, y: number) => `${x},${y}` as PointId
export const yOf = (id: PointId) => Number(id.split(",")[1])

export type Board = {
	mode: Mode
	points: ReadonlyArray<PointId>
	lines: ReadonlyArray<ReadonlyArray<PointId>>
	/** neighbours.get(a).get(b) is the point beyond b on the line a→b, or null at the line's end. */
	neighbours: ReadonlyMap<PointId, ReadonlyMap<PointId, PointId | null>>
}

const p = pointId
const col = (x: number, ys: Array<number>) => ys.map((y) => p(x, y))
const row = (y: number, xs: Array<number>) => xs.map((x) => p(x, y))
const diag = (...xys: Array<[number, number]>) => xys.map(([x, y]) => p(x, y))

export const LINES_16: ReadonlyArray<ReadonlyArray<PointId>> = [
	// square rows
	...[2, 3, 4, 5, 6].map((y) => row(y, [0, 1, 2, 3, 4])),
	// columns: the middle one runs through both triangles
	...[0, 1, 3, 4].map((x) => col(x, [2, 3, 4, 5, 6])),
	col(2, [0, 1, 2, 3, 4, 5, 6, 7, 8]),
	// triangle cross bars
	row(1, [1, 2, 3]),
	row(0, [0, 2, 4]),
	row(7, [1, 2, 3]),
	row(8, [0, 2, 4]),
	// triangle sides continue into the square's diamond
	diag([0, 0], [1, 1], [2, 2], [3, 3], [4, 4]),
	diag([4, 0], [3, 1], [2, 2], [1, 3], [0, 4]),
	diag([0, 8], [1, 7], [2, 6], [3, 5], [4, 4]),
	diag([4, 8], [3, 7], [2, 6], [1, 5], [0, 4]),
	// the square's two long diagonals
	diag([0, 2], [1, 3], [2, 4], [3, 5], [4, 6]),
	diag([4, 2], [3, 3], [2, 4], [1, 5], [0, 6]),
]

const inSquare = (id: PointId) => {
	const y = yOf(id)
	return y >= 2 && y <= 6
}

const build = (mode: Mode): Board => {
	const lines =
		mode === 16
			? LINES_16
			: LINES_16.flatMap((line) => {
					const inside = line.filter(inSquare)
					return inside.length >= 2 ? [inside] : []
				})
	const points = [...new Set(lines.flat())].sort((a, b) => yOf(a) - yOf(b) || a.localeCompare(b))
	const neighbours = new Map<PointId, Map<PointId, PointId | null>>(
		points.map((id) => [id, new Map()]),
	)
	for (const line of lines) {
		line.forEach((id, i) => {
			const prev = line[i - 1]
			const next = line[i + 1]
			if (next) {
				neighbours.get(id)?.set(next, line[i + 2] ?? null)
			}
			if (prev) {
				neighbours.get(id)?.set(prev, line[i - 2] ?? null)
			}
		})
	}
	return { mode, points, lines, neighbours }
}

const memo = new Map<Mode, Board>()

export const board = (mode: Mode): Board => {
	let b = memo.get(mode)
	if (!b) {
		memo.set(mode, (b = build(mode)))
	}
	return b
}
