// Runs the TypeScript engine and the compiled Bend 2 model side by side and fails on any difference.
// `bun run verify` builds the model first (verification/build/model.mjs), then runs this from the repo root.
//
// It does two jobs:
//  1. conformance: on seeded playouts and random positions, for both boards and several rule
//     configs, the model and the engine must give the same legal turns, the same states and captures
//     after a turn, the same refusals (with the same reason) and the same DAM claims.
//  2. the laws the proofs state about the model, asserted on the engine for every state it visits:
//     stone counts never go up (3), applyTurn and claimDam do not change their input (5),
//     and the same state and turn give the same result (6).
import {
	applyTurn,
	board,
	claimDam,
	customRules,
	initialState,
	legalTurns,
	outcome,
	presetRules,
} from "../packages/engine/src/index"
import type {
	GameState,
	Mode,
	PointId,
	RulesConfig,
	Seat,
	Turn,
} from "../packages/engine/src/index"
import model from "./build/model.mjs"

// ---- Bend values ----

type BendList = { $: "Nil" } | { $: "Con"; head: unknown; tail: BendList }
type Bend = Record<string, any>

const m = model as Record<string, (...args: Array<any>) => any>
const call = (name: string, ...args: Array<unknown>) => {
	const fn = m[name]
	if (!fn) {
		throw new Error(`the model has no def ${name}`)
	}
	return fn(...args)
}

const list = (xs: ReadonlyArray<unknown>): BendList =>
	xs.reduceRight<BendList>((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" })
const array = <T>(l: BendList): Array<T> => {
	const out: Array<T> = []
	for (let at = l; at.$ === "Con"; at = at.tail) {
		out.push(at.head as T)
	}
	return out
}
// Bool is a plain JavaScript boolean in the compiled model
const bool = (b: boolean) => b
const isTrue = (b: boolean) => b === true

// ---- the engine and the model name things differently ----

const seatNo = (seat: Seat) => (seat === "A" ? 0 : 1)
const num = (id: PointId) => {
	const [x, y] = id.split(",").map(Number)
	return 10 * y! + x!
}
const pid = (n: number) => `${n % 10},${Math.floor(n / 10)}` as PointId

const KING = { none: 0, oddSteps: 1, flying: 2 } as const
const PROMO = { apex: 0, farRow: 1 } as const

const toRules = (r: RulesConfig) => ({
	$: "Rules",
	mode: r.mode,
	backward: bool(r.backwardMove),
	mustCapture: bool(r.mustCapture),
	damPenalty: r.damPenalty,
	mustCont: bool(r.mustContinueJump),
	king: KING[r.king],
	promo: PROMO[r.promotionTarget],
})

const toState = (s: GameState) => ({
	$: "State",
	rules: toRules(s.rules),
	turn: seatNo(s.turn),
	stones: list(
		[...s.board].map(([id, st]) => ({
			$: "Stone",
			at: num(id),
			owner: seatNo(st.seat),
			king: bool(st.king),
		})),
	),
	dam: s.pendingDam
		? {
				$: "Some",
				value: { $: "Dam", against: seatNo(s.pendingDam.against), count: s.pendingDam.count },
			}
		: { $: "None" },
})

const toTurn = (t: Turn) => ({ $: "Turn", seat: seatNo(t.seat), path: list(t.path.map(num)) })

const REASON = {
	not_your_turn: 0,
	not_your_stone: 1,
	bad_path: 2,
	must_capture: 3,
	must_continue_jump: 4,
	backward_step: 5,
	king_step_count: 6,
} as const
const DAM_REASON = { no_pending_dam: 0, wrong_count: 1, not_opponent_stone: 2 } as const

// ---- a state as a comparable string ----

type Stones = Array<{ id: number; owner: number; king: boolean }>
const stoneKey = (stones: Stones) =>
	stones
		.map((s) => `${s.id}:${s.owner}${s.king ? "K" : ""}`)
		.sort()
		.join(",")
const engineStones = (s: GameState): Stones =>
	[...s.board].map(([id, st]) => ({ id: num(id), owner: seatNo(st.seat), king: st.king }))
const modelStones = (s: Bend): Stones =>
	array<Bend>(s.stones).map((st) => ({ id: st.at, owner: st.owner, king: isTrue(st.king) }))

const engineKey = (s: GameState) =>
	`${stoneKey(engineStones(s))}|${seatNo(s.turn)}|${
		s.pendingDam ? `${seatNo(s.pendingDam.against)}x${s.pendingDam.count}` : "-"
	}`
const modelKey = (s: Bend) =>
	`${stoneKey(modelStones(s))}|${s.turn}|${
		s.dam.$ === "Some" ? `${s.dam.value.against}x${s.dam.value.count}` : "-"
	}`

// every field, in map order, so a changed or reordered input shows up (law 5, law 6)
const snapshot = (s: GameState) =>
	JSON.stringify([
		s.rules,
		[...s.board],
		s.turn,
		s.pendingDam,
		s.quietMoves,
		[...s.positions],
		s.ply,
	])

const countsOf = (s: GameState) => {
	const n = { A: 0, B: 0 }
	for (const st of s.board.values()) {
		n[st.seat]++
	}
	return n
}

// ---- checks ----

const failures: Array<string> = []
const fail = (where: string, what: string) => {
	if (failures.length < 20) {
		failures.push(`${where}\n    ${what}`)
	}
}
const reasons = new Map<string, number>()
const stats = {
	states: 0,
	turns: 0,
	multiJumps: 0,
	promotions: 0,
	missed: 0,
	claims: 0,
	refusals: 0,
	kingSlides: 0,
	damPending: 0,
}

/** Law 3, on the engine: no seat has more stones after a turn or a claim. */
const lawCountsNeverUp = (where: string, before: GameState, after: GameState) => {
	const a = countsOf(before)
	const b = countsOf(after)
	if (b.A > a.A || b.B > a.B) {
		fail(where, `stone counts went up: ${a.A}/${a.B} to ${b.A}/${b.B}`)
	}
}

type Rng = () => number
const rngFrom = (seed: number): Rng => {
	let a = seed >>> 0
	return () => {
		a = (a + 0x6d_2b_79_f5) >>> 0
		let t = a
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
}
const pick = <T>(rng: Rng, xs: ReadonlyArray<T>) => xs[Math.floor(rng() * xs.length)]!
const shuffle = <T>(rng: Rng, xs: ReadonlyArray<T>) => {
	const out = [...xs]
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1))
		;[out[i], out[j]] = [out[j]!, out[i]!]
	}
	return out
}

const LINES = { 16: call("lines16"), 10: call("lines10") }

// ---- the boards ----

const checkBoards = () => {
	for (const mode of [16, 10] as const) {
		const b = board(mode)
		for (let n = 0; n < 90; n++) {
			const want = [...(b.neighbours.get(pid(n)) ?? [])]
				.map(([to, beyond]) => `${num(to)}>${beyond ? num(beyond) : 255}`)
				.sort()
			const got = array<Bend>(call("linksOf", LINES[mode], n))
				.map((l) => `${l.to}>${l.beyond}`)
				.sort()
			if (want.join() !== got.join()) {
				fail(`board ${mode}, point ${n}`, `engine ${want} model ${got}`)
			}
		}
	}
}

// ---- one position ----

const pathKey = (t: Turn) => t.path.map(num).join(">")

/** The points where `seat` has a stone. */
const stonesOf = (s: GameState, seat: Seat): Array<PointId> =>
	[...s.board].flatMap(([id, st]) => (st.seat === seat ? [id] : []))

/** A turn the engine may or may not accept: a legal one, bent in a few ways. */
const illegalTurns = (rng: Rng, s: GameState, legal: ReadonlyArray<Turn>): Array<Turn> => {
	const points = board(s.rules.mode).points
	const mine = stonesOf(s, s.turn)
	const other: Seat = s.turn === "A" ? "B" : "A"
	const out: Array<Turn> = [
		{ seat: other, path: [pick(rng, points), pick(rng, points)] },
		{ seat: s.turn, path: [pick(rng, points)] },
		{ seat: s.turn, path: [pick(rng, points), pick(rng, points)] },
		{ seat: s.turn, path: [pick(rng, points), pick(rng, points), pick(rng, points)] },
	]
	if (mine.length > 0) {
		const from = pick(rng, mine)
		out.push(
			{ seat: s.turn, path: [from, pick(rng, points)] },
			{ seat: s.turn, path: [from, pick(rng, points), pick(rng, points)] },
		)
		// a neighbour or a point on a ray: what the checks after the first few are about
		const links = [...(board(s.rules.mode).neighbours.get(from) ?? [])]
		if (links.length > 0) {
			const [next, beyond] = pick(rng, links)
			out.push({ seat: s.turn, path: [from, next] })
			if (beyond) {
				out.push({ seat: s.turn, path: [from, beyond] })
			}
			if (beyond) {
				out.push({ seat: s.turn, path: [from, next, beyond] })
			}
		}
	}
	if (legal.length > 0) {
		const t = pick(rng, legal)
		out.push(
			{ seat: other, path: t.path },
			{ seat: t.seat, path: t.path.slice(0, -1) },
			{ seat: t.seat, path: [...t.path, pick(rng, points)] },
			{ seat: t.seat, path: [...t.path].reverse() },
		)
	}
	return out
}

/** Compares everything the model and the engine do on one state. Returns the engine's legal turns. */
const checkState = (where: string, rng: Rng, s: GameState): Array<Turn> => {
	stats.states++
	if (s.pendingDam) {
		stats.damPending++
	}
	const ls = LINES[s.rules.mode]
	const ms = toState(s)
	const before = snapshot(s)

	const legal = [...legalTurns(s)]
	const modelTurns = array<Bend>(call("legalTurns", ls, ms)).map((t) =>
		array<number>(t.path).join(">"),
	)
	const want = legal.map(pathKey).sort().join(" ")
	if (want !== modelTurns.sort().join(" ")) {
		fail(where, `legal turns differ\n    engine ${want}\n    model  ${modelTurns.sort().join(" ")}`)
		return legal
	}

	// turns: a few legal ones, and a few that are not
	const sample = shuffle(rng, legal).slice(0, 4)
	const refused = illegalTurns(rng, s, legal)
	for (const t of [...sample, ...refused]) {
		const here = `${where}, turn ${t.seat}:${pathKey(t)}`
		const got = applyTurn(s, t)
		// law 6: the same state and turn give the same result
		const again = applyTurn(s, t)
		if (JSON.stringify(got) !== JSON.stringify(again) || snapshot(s) !== before) {
			fail(here, "applyTurn gave a different result, or changed its input (laws 5 and 6)")
		}
		const res = call("applyTurn", ls, ms, toTurn(t)) as Bend
		stats.turns++
		if (!got.ok) {
			stats.refusals++
			reasons.set(got.error.reason, (reasons.get(got.error.reason) ?? 0) + 1)
			if (res.$ !== "Illegal") {
				fail(here, `engine refused (${got.error.reason}), model accepted`)
			} else if (res.reason !== REASON[got.error.reason]) {
				fail(here, `engine reason ${got.error.reason}, model reason code ${res.reason}`)
			}
			continue
		}
		const { state, captured, promoted, missedCapture } = got.value
		lawCountsNeverUp(here, s, state)
		if (captured.length > 1) {
			stats.multiJumps++
		}
		if (promoted) {
			stats.promotions++
		}
		if (missedCapture) {
			stats.missed++
		}
		const first = t.path[0]
		if (t.path.length === 2 && first && s.board.get(first)?.king && !captured.length) {
			stats.kingSlides++
		}
		if (res.$ !== "Legal") {
			fail(here, "engine accepted, model refused")
			continue
		}
		const out = res.out
		if (engineKey(state) !== modelKey(out.state)) {
			fail(here, `states differ\n    engine ${engineKey(state)}\n    model  ${modelKey(out.state)}`)
		}
		if (captured.map(num).join() !== array<number>(out.captured).join()) {
			fail(
				here,
				`captured differ: engine ${captured.map(num)} model ${array<number>(out.captured)}`,
			)
		}
		if (promoted !== isTrue(out.promoted)) {
			fail(here, "promoted differs")
		}
		if (missedCapture !== isTrue(out.missed)) {
			fail(here, "missedCapture differs")
		}
	}

	// DAM claims: the right ones, and ones that break each check in turn
	for (const [seat, points] of damClaims(rng, s)) {
		const here = `${where}, claim ${seat}:${points.map(num)}`
		const got = claimDam(s, seat, points)
		const again = claimDam(s, seat, points)
		if (JSON.stringify(got) !== JSON.stringify(again) || snapshot(s) !== before) {
			fail(here, "claimDam gave a different result, or changed its input (laws 5 and 6)")
		}
		const res = call("claimDam", ms, seatNo(seat), list(points.map(num))) as Bend
		stats.claims++
		if (!got.ok) {
			reasons.set(got.error.reason, (reasons.get(got.error.reason) ?? 0) + 1)
			if (res.$ !== "DamBad") {
				fail(here, `engine refused (${got.error.reason}), model accepted`)
			} else if (res.reason !== DAM_REASON[got.error.reason]) {
				fail(here, `engine reason ${got.error.reason}, model reason code ${res.reason}`)
			}
			continue
		}
		lawCountsNeverUp(here, s, got.value)
		if (res.$ !== "DamOk") {
			fail(here, "engine accepted, model refused")
		} else if (engineKey(got.value) !== modelKey(res.state)) {
			fail(
				here,
				`states differ\n    engine ${engineKey(got.value)}\n    model  ${modelKey(res.state)}`,
			)
		}
	}
	return legal
}

/** Claims on this state: valid ones for the player to move, and bent ones. */
const damClaims = (rng: Rng, s: GameState): Array<[Seat, Array<PointId>]> => {
	const other: Seat = s.turn === "A" ? "B" : "A"
	const theirs = shuffle(rng, stonesOf(s, other))
	const mine = stonesOf(s, s.turn)
	const dam = s.pendingDam
	if (!dam) {
		return rng() < 0.2 ? [[s.turn, theirs.slice(0, 2)]] : []
	}
	const n = dam.count
	const ok = theirs.slice(0, n)
	const out: Array<[Seat, Array<PointId>]> = [
		[s.turn, ok],
		[other, ok],
	]
	out.push([s.turn, theirs.slice(0, n + 1)], [s.turn, theirs.slice(0, Math.max(0, n - 1))])
	if (ok[0]) {
		out.push([s.turn, [...ok.slice(0, n - 1), ok[0]]])
	}
	if (mine[0]) {
		out.push([s.turn, [...ok.slice(0, n - 1), mine[0]]])
	}
	out.push([s.turn, [...ok.slice(0, n - 1), pid(88)]])
	return out
}

// ---- playouts and random positions ----

const CONFIGS: Array<[string, (mode: Mode) => RulesConfig]> = [
	["klasik", (mode) => presetRules("klasik", mode)],
	["wajib-makan", (mode) => presetRules("wajib-makan", mode)],
	["raja-terbang", (mode) => presetRules("raja-terbang", mode)],
	[
		"stop early, penalty 1",
		(mode) => customRules({ mode, mustContinueJump: false, damPenalty: 1 }),
	],
	["no kings, penalty 2", (mode) => customRules({ mode, king: "none", damPenalty: 2 })],
	[
		"far row, backward",
		(mode) => customRules({ mode, promotionTarget: "farRow", backwardMove: true }),
	],
	["flying, no dam", (mode) => customRules({ mode, king: "flying", damPenalty: 0 })],
]

const playout = (name: string, rules: RulesConfig, seed: number, plies: number) => {
	const rng = rngFrom(seed)
	let s = initialState(rules, rng() < 0.5 ? "A" : "B")
	for (let ply = 0; ply < plies; ply++) {
		const where = `${name}/${rules.mode} seed ${seed} ply ${ply}`
		const legal = checkState(where, rng, s)
		if (outcome(s).kind !== "ongoing" || legal.length === 0) {
			return
		}
		// a pending claim is taken half the time, so both the claim and the lapse are played
		if (s.pendingDam && rng() < 0.5) {
			const mine = stonesOf(s, s.turn === "A" ? "B" : "A")
			const claim = claimDam(s, s.turn, shuffle(rng, mine).slice(0, s.pendingDam.count))
			if (claim.ok) {
				s = claim.value
				continue
			}
		}
		// captures and advances are preferred, so kings and multi-jumps show up
		const turn = pick(
			rng,
			rng() < 0.6 ? legal.filter((t) => t.path.length > 2).concat(legal) : legal,
		)
		const advance = (t: Turn) => {
			const dy = (id: PointId | undefined) => Number(id?.split(",")[1] ?? 0)
			return (dy(t.path.at(-1)) - dy(t.path[0])) * (s.turn === "A" ? 1 : -1)
		}
		const best = rng() < 0.5 ? [...legal].sort((a, b) => advance(b) - advance(a))[0]! : turn
		const next = applyTurn(s, best)
		if (!next.ok) {
			return fail(where, `the engine refused its own legal turn ${pathKey(best)}`)
		}
		s = next.value.state
	}
}

/** A made-up position: stones and kings anywhere, sometimes with a claim pending. */
const randomPosition = (rng: Rng, rules: RulesConfig): GameState => {
	const base = initialState(rules, rng() < 0.5 ? "A" : "B")
	const fill = 0.15 + rng() * 0.5
	const stones = new Map<PointId, { seat: Seat; king: boolean }>()
	for (const id of board(rules.mode).points) {
		if (rng() < fill) {
			stones.set(id, { seat: rng() < 0.5 ? "A" : "B", king: rng() < 0.3 })
		}
	}
	const against: Seat = base.turn === "A" ? "B" : "A"
	const pendingDam =
		rules.damPenalty > 0 && !rules.mustCapture && rng() < 0.4
			? { against, count: 1 + Math.floor(rng() * rules.damPenalty) }
			: null
	return { ...base, board: stones, pendingDam }
}

// ---- run ----

const started = performance.now()
checkBoards()
for (const [name, rules] of CONFIGS) {
	for (const mode of [16, 10] as const) {
		for (let seed = 1; seed <= 6; seed++) {
			playout(name, rules(mode), seed * 101, 150)
		}
		const rng = rngFrom(7 + mode)
		for (let i = 0; i < 150; i++) {
			checkState(`${name}/${mode} position ${i}`, rng, randomPosition(rng, rules(mode)))
		}
	}
}

console.log(
	`conformance: ${stats.states} states, ${stats.turns} turns tried (${stats.refusals} refused), ` +
		`${stats.claims} DAM claims, in ${((performance.now() - started) / 1000).toFixed(1)} s`,
)
console.log(
	`coverage: ${stats.multiJumps} multi-jumps, ${stats.promotions} promotions, ${stats.kingSlides} king slides, ` +
		`${stats.missed} missed captures, ${stats.damPending} states with a claim pending`,
)

console.log(`refusals by reason: ${[...reasons].map(([r, n]) => `${r} ${n}`).join(", ")}`)

// a run that never reached these would prove little
const needs: Array<[string, number]> = [
	["multi-jumps", stats.multiJumps],
	["promotions", stats.promotions],
	["king slides", stats.kingSlides],
	["missed captures", stats.missed],
	["refusals", stats.refusals],
	["DAM claims", stats.claims],
]
for (const r of [...Object.keys(REASON), ...Object.keys(DAM_REASON)]) {
	needs.push([`refusals for ${r}`, reasons.get(r) ?? 0])
}
for (const [what, n] of needs) {
	if (n === 0) {
		fail("coverage", `no ${what} were played`)
	}
}

if (failures.length > 0) {
	console.error(`FAILED: ${failures.length} difference(s)\n${failures.join("\n")}`)
	process.exit(1)
}
console.log("conformance: the engine and the model agree, and laws 3, 5 and 6 hold on the engine")
