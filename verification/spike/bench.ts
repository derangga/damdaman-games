// Spike: call the compiled Bend 2 model from TypeScript and time legalSteps.
// Build the model first with the command in ../README.md, then run this from the repo root.
// The model has single steps only, so this does not measure captures or multi-jumps.
import model from "./model.mjs"

type BendList = { $: "Nil" } | { $: "Con"; head: unknown; tail: BendList }
type Step = { $: "Step"; src: number; dst: number }

const RUNS = 1000
const MID_GAME_TURNS = 12

const toArray = <T>(list: BendList): Array<T> => {
	const out: Array<T> = []
	for (let l = list; l.$ === "Con"; l = l.tail) {
		out.push(l.head as T)
	}
	return out
}

// a deliberately naive TypeScript version, written only to check the model's answer
const COORD_LINES: Array<Array<[number, number]>> = [
	...[2, 3, 4, 5, 6].map((y) => [0, 1, 2, 3, 4].map((x): [number, number] => [x, y])),
	...[0, 1, 3, 4].map((x) => [2, 3, 4, 5, 6].map((y): [number, number] => [x, y])),
	[0, 1, 2, 3, 4, 5, 6, 7, 8].map((y): [number, number] => [2, y]),
	[
		[1, 1],
		[2, 1],
		[3, 1],
	],
	[
		[0, 0],
		[2, 0],
		[4, 0],
	],
	[
		[1, 7],
		[2, 7],
		[3, 7],
	],
	[
		[0, 8],
		[2, 8],
		[4, 8],
	],
	[
		[0, 0],
		[1, 1],
		[2, 2],
		[3, 3],
		[4, 4],
	],
	[
		[4, 0],
		[3, 1],
		[2, 2],
		[1, 3],
		[0, 4],
	],
	[
		[0, 8],
		[1, 7],
		[2, 6],
		[3, 5],
		[4, 4],
	],
	[
		[4, 8],
		[3, 7],
		[2, 6],
		[1, 5],
		[0, 4],
	],
	[
		[0, 2],
		[1, 3],
		[2, 4],
		[3, 5],
		[4, 6],
	],
	[
		[4, 2],
		[3, 3],
		[2, 4],
		[1, 5],
		[0, 6],
	],
]
const id = ([x, y]: [number, number]) => 10 * y + x
const NEXT = new Map<number, Set<number>>()
for (const line of COORD_LINES) {
	line.forEach((p, i) => {
		const set = NEXT.get(id(p)) ?? new Set<number>()
		if (i > 0) {
			set.add(id(line[i - 1]))
		}
		if (i < line.length - 1) {
			set.add(id(line[i + 1]))
		}
		NEXT.set(id(p), set)
	})
}
const refSteps = (stones: Map<number, number>, turn: number): Array<string> => {
	const out: Array<string> = []
	for (const [at, owner] of stones) {
		if (owner !== turn) {
			continue
		}
		for (const to of NEXT.get(at) ?? []) {
			const forward =
				turn === 0
					? Math.floor(to / 10) >= Math.floor(at / 10)
					: Math.floor(to / 10) <= Math.floor(at / 10)
			if (forward && !stones.has(to)) {
				out.push(`${at}-${to}`)
			}
		}
	}
	return out.sort()
}

const stonesOf = (game: { turn: number; stones: BendList }) =>
	new Map(toArray<{ at: number; owner: number }>(game.stones).map((s) => [s.at, s.owner]))

const stepKeys = (steps: BendList) =>
	toArray<Step>(steps)
		.map((s) => `${s.src}-${s.dst}`)
		.sort()

const time = (label: string, run: () => unknown) => {
	for (let i = 0; i < 100; i++) {
		run()
	} // warm up the JIT
	const ms: Array<number> = []
	for (let i = 0; i < RUNS; i++) {
		const t = performance.now()
		run()
		ms.push(performance.now() - t)
	}
	ms.sort((a, b) => a - b)
	const at = (q: number) => ms[Math.floor(q * (RUNS - 1))]
	const total = ms.reduce((a, b) => a + b, 0)
	console.log(
		`${label}: ${RUNS} runs, total ${total.toFixed(1)} ms, mean ${((total / RUNS) * 1000).toFixed(1)} us, median ${(at(0.5) * 1000).toFixed(1)} us, p95 ${(at(0.95) * 1000).toFixed(1)} us, max ${(at(1) * 1000).toFixed(1)} us`,
	)
}

const call = model as unknown as Record<string, (...args: Array<unknown>) => any>
const board = call.board()
const startGame = call.start()
const midGame = call.play(MID_GAME_TURNS, board, startGame)

for (const [name, game] of [
	["start", startGame],
	["mid-game", midGame],
] as const) {
	const got = stepKeys(call.legalSteps(board, game))
	const want = refSteps(stonesOf(game), game.turn)
	if (JSON.stringify(got) !== JSON.stringify(want)) {
		throw new Error(`${name}: model and TypeScript disagree\nmodel: ${got}\nts:    ${want}`)
	}
	console.log(`${name}: ${got.length} legal steps, same as the TypeScript check`)
}

time("legalSteps, start position", () => call.legalSteps(board, startGame))
time(`legalSteps, after ${MID_GAME_TURNS} turns`, () => call.legalSteps(board, midGame))
time("naive TypeScript, start position", () => refSteps(stonesOf(startGame), 0))

// the model's inputs are reused by every run, so check they came through unchanged
const again = stepKeys(call.legalSteps(board, startGame)).length
if (again !== 9) {
	throw new Error(`inputs changed during the runs: ${again} steps`)
}
