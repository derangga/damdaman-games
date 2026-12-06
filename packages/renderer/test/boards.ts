// Board and stone fixtures for the tests and the dev page, built from the renderer's own types.
import type { BoardData, PointId, StoneInstance } from "../src/renderer"

const row = (y: number, xs: Array<number>) => xs.map((x) => `${x},${y}`)
const col = (x: number, ys: Array<number>) => ys.map((y) => `${x},${y}`)
const diag = (...xys: Array<[number, number]>) => xys.map(([x, y]) => `${x},${y}`)

const LINES_16: ReadonlyArray<ReadonlyArray<PointId>> = [
	...[2, 3, 4, 5, 6].map((y) => row(y, [0, 1, 2, 3, 4])),
	...[0, 1, 3, 4].map((x) => col(x, [2, 3, 4, 5, 6])),
	col(2, [0, 1, 2, 3, 4, 5, 6, 7, 8]),
	row(1, [1, 2, 3]),
	row(0, [0, 2, 4]),
	row(7, [1, 2, 3]),
	row(8, [0, 2, 4]),
	diag([0, 0], [1, 1], [2, 2], [3, 3], [4, 4]),
	diag([4, 0], [3, 1], [2, 2], [1, 3], [0, 4]),
	diag([0, 8], [1, 7], [2, 6], [3, 5], [4, 4]),
	diag([4, 8], [3, 7], [2, 6], [1, 5], [0, 4]),
	diag([0, 2], [1, 3], [2, 4], [3, 5], [4, 6]),
	diag([4, 2], [3, 3], [2, 4], [1, 5], [0, 6]),
]

const yOf = (id: PointId) => Number(id.split(",")[1])
const make = (lines: ReadonlyArray<ReadonlyArray<PointId>>): BoardData => ({
	lines,
	points: [...new Set(lines.flat())].sort((a, b) => yOf(a) - yOf(b) || a.localeCompare(b)),
})

export const board16 = make(LINES_16)
export const board10 = make(
	LINES_16.flatMap((line) => {
		const inside = line.filter((id) => yOf(id) >= 2 && yOf(id) <= 6)
		return inside.length >= 2 ? [inside] : []
	}),
)

/** Seat A on the small-y half, B on the other, row 4 empty. */
export const startStones = (board: BoardData): Array<StoneInstance> =>
	board.points
		.filter((point) => yOf(point) !== 4)
		.map((point) => ({ point, seat: yOf(point) < 4 ? "A" : "B", king: false }))
