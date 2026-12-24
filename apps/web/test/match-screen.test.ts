import { describe, expect, test } from "bun:test"
import { applyTurn, customRules, initialState, legalTurns, presetRules } from "@damdaman/engine"
import type { GameState, PointId } from "@damdaman/engine"
import { AtomRegistry } from "effect/reactivity"
import { capturedBy, stonesLeft } from "../src/match/captured"
import { BANK_MS, clockText, matchClocks, reading } from "../src/match/clock"
import { damCandidates, pickDam } from "../src/match/dam"
import { jumpCount } from "../src/match/path"
import { botSource, levelName } from "../src/match/bot-source"
import { defaultSetup, localSource } from "../src/match/local-source"
import { IllegalDam, IllegalTurn, NotPlaying, StaleSeq } from "@damdaman/protocol"
import { rulesHint } from "../src/match/hint"
import { rejectionText } from "../src/match/rejection"
import { m } from "../src/paraglide/messages.js"
import { inLocale, LOCALES } from "./locale"
import { connectMatch, serverAtom, settledAtom, settledOutcomeAtom } from "../src/match/store"

const p = (id: string) => id as PointId

describe("the clock", () => {
	test("a full bank is a full ring, and the seconds round up", () => {
		expect(reading(BANK_MS)).toEqual({ seconds: 300, fraction: 1, warning: false })
		expect(reading(BANK_MS - 1).seconds).toBe(300) // 299.999 s left still reads 300
		expect(reading(BANK_MS / 2)).toMatchObject({ seconds: 150, fraction: 0.5 })
	})

	test("a bank that grew past the start stays a full ring", () => {
		expect(reading(BANK_MS + 20_000)).toMatchObject({ seconds: 320, fraction: 1 })
	})

	test("the last 10 seconds warn", () => {
		expect(reading(11_000).warning).toBe(false)
		expect(reading(10_000).warning).toBe(true)
		expect(reading(1).warning).toBe(true)
	})

	test("the clock stops at 0 and never goes negative", () => {
		expect(reading(0)).toEqual({ seconds: 0, fraction: 0, warning: false })
		expect(reading(-5000)).toEqual({ seconds: 0, fraction: 0, warning: false })
	})

	test("the card writes the time as m:ss", () => {
		expect(clockText(300)).toBe("5:00")
		expect(clockText(65)).toBe("1:05")
		expect(clockText(9)).toBe("0:09")
	})

	test("the player to move counts down to the deadline, and the other stands at its bank", () => {
		const local = registry0()
		const game = { ...local.game, ply: 2 }
		const online = { ...local, game, turnDeadline: 1_100_000, banks: { A: 0, B: 200_000 } }
		expect(matchClocks(online, 1_040_000)).toEqual({
			A: reading(60_000),
			B: reading(200_000),
		})
	})

	test("before the first move the clock never shows more than the bank", () => {
		const local = registry0()
		const banks = { A: BANK_MS, B: BANK_MS }
		const online = { ...local, turnDeadline: 1_000_000 + BANK_MS + 3500, banks }
		expect(matchClocks(online, 1_000_000)).toEqual({ A: reading(BANK_MS), B: reading(BANK_MS) })
		expect(matchClocks(online, 1_010_000)?.A).toEqual(reading(BANK_MS - 6500))
		// After it, a bank may grow past the start.
		const later = { ...online, game: { ...local.game, ply: 2 } }
		expect(matchClocks(later, 1_000_000)?.A).toEqual(reading(BANK_MS + 3500))
	})

	test("local play and a match that is not playing show no clock", () => {
		const local = registry0()
		expect(matchClocks(local, Date.now())).toBeNull()
		expect(matchClocks({ ...local, turnDeadline: 1, status: "ended" }, 0)).toBeNull()
		expect(matchClocks(null, 0)).toBeNull()
	})
})

describe("captured stones", () => {
	const start = initialState(customRules({ mode: 10 }), "A")

	test("nobody has captured anything at the start", () => {
		expect(stonesLeft(start, "A")).toBe(10)
		expect(capturedBy(start, "A")).toBe(0)
		expect(capturedBy(start, "B")).toBe(0)
	})

	test("a seat counts the other seat's missing stones, however they went", () => {
		const board = new Map(start.board)
		const [bStone] = [...board].filter(([, s]) => s.seat === "B")
		board.delete(bStone![0])
		const game: GameState = { ...start, board }
		expect(capturedBy(game, "A")).toBe(1)
		expect(capturedBy(game, "B")).toBe(0)
		expect(stonesLeft(game, "B")).toBe(9)
	})

	test("the starting count follows the mode", () => {
		expect(capturedBy(initialState(customRules({ mode: 16 }), "A"), "A")).toBe(0)
	})
})

describe("DAM picking", () => {
	const candidates = [p("0,0"), p("1,0"), p("2,0"), p("3,0")]

	test("each tap on an opponent stone is collected, and the claim goes out at the count", () => {
		let state = pickDam([], p("1,0"), candidates, 3)
		expect(state).toEqual({ picked: [p("1,0")], done: false })
		state = pickDam(state.picked, p("3,0"), candidates, 3)
		expect(state.done).toBe(false)
		state = pickDam(state.picked, p("0,0"), candidates, 3)
		expect(state).toEqual({ picked: [p("1,0"), p("3,0"), p("0,0")], done: true })
	})

	test("a second tap drops the pick, and a tap on another stone is ignored", () => {
		expect(pickDam([p("1,0")], p("1,0"), candidates, 3).picked).toEqual([])
		expect(pickDam([p("1,0")], p("4,4"), candidates, 3).picked).toEqual([p("1,0")])
	})

	test("picks never go past the count", () => {
		expect(pickDam([p("0,0")], p("1,0"), candidates, 1)).toEqual({ picked: [p("0,0")], done: true })
	})

	test("the candidates are the stones of the seat that missed", () => {
		const game: GameState = {
			...initialState(customRules({ mode: 10 }), "A"),
			pendingDam: { against: "B", count: 3 },
		}
		const found = damCandidates(game)
		expect(found).toHaveLength(10)
		expect(found.every((point) => game.board.get(point)?.seat === "B")).toBe(true)
		expect(damCandidates({ ...game, pendingDam: null })).toEqual([])
	})
})

describe("play badge", () => {
	test("counts the edges that jump an opposing stone", () => {
		const game = initialState(customRules({ mode: 10 }), "A")
		const turns = legalTurns(game)
		const step = turns.find((turn) => turn.path.length === 2)!
		expect(jumpCount(game, step.path)).toBe(0)

		// Walk random turns until a capture shows up, and check the badge against the engine.
		let state = game
		for (let i = 0; i < 200; i++) {
			const jump = legalTurns(state).find(
				(turn) => turn.path.length >= 2 && jumpCount(state, turn.path) > 0,
			)
			if (jump) {
				const done = applyTurn(state, { seat: state.turn, path: jump.path })
				expect(done.ok && done.value.captured.length).toBe(jumpCount(state, jump.path))
				return
			}
			const next = legalTurns(state)[i % legalTurns(state).length]!
			const moved = applyTurn(state, { seat: state.turn, path: next.path })
			if (!moved.ok) {
				break
			}
			state = moved.value.state
		}
		throw new Error("no capture found")
	})
})

describe("every rejection has a line to show, in both languages", () => {
	const turnReasons = IllegalTurn.fields.reason.literals
	const damReasons = IllegalDam.fields.reason.literals
	const rejections = [
		...turnReasons.map((reason) => new IllegalTurn({ reason })),
		...damReasons.map((reason) => new IllegalDam({ reason })),
		new StaleSeq({ expected: 1, got: 0 }),
		new NotPlaying({ status: "ended" }),
	]

	test("each one has its own text", () => {
		for (const locale of LOCALES) {
			const texts = inLocale(locale, () => rejections.map(rejectionText))
			expect(new Set(texts).size).toBe(rejections.length)
		}
	})

	test("the words", () => {
		expect(rejectionText(new IllegalTurn({ reason: "must_capture" }))).toContain("capture")
		expect(
			String(inLocale("id", () => rejectionText(new IllegalTurn({ reason: "must_capture" })))),
		).toBe("Kamu wajib makan kalau bisa.")
		expect(String(inLocale("id", () => rejectionText(new NotPlaying({ status: "ended" }))))).toBe(
			"Pertandingan sudah selesai.",
		)
	})
})

describe("the rules hint", () => {
	const rules = presetRules("klasik", 16)

	test("names the side and where a stone becomes a king, in both languages", () => {
		expect(rulesHint("A", "Dimas", rules)).toBe(
			"You play the ring stones from the bottom. A stone that reaches the far tip of Dimas's triangle, point 2,8, becomes a king.",
		)
		expect(
			inLocale("id", () => rulesHint("B", "Dimas", { ...rules, promotionTarget: "farRow" })),
		).toBe(
			"Kamu memainkan bidak merah dari bawah. Bidak yang sampai di titik mana pun pada baris belakang Dimas menjadi raja.",
		)
		expect(inLocale("id", () => rulesHint("A", "Dimas", { ...rules, king: "none" }))).toBe(
			"Kamu memainkan bidak cincin dari bawah. Tidak ada bidak yang menjadi raja di pertandingan ini.",
		)
	})
})

describe("settled view", () => {
	test("the cards and the result wait for the animation queue", () => {
		const registry = AtomRegistry.make()
		const actions = connectMatch(registry, localSource(defaultSetup, "A"))
		expect(registry.get(settledAtom)).toBe(registry.get(serverAtom))
		const turn = legalTurns(registry.get(serverAtom)!.game)[0]!
		turn.path.forEach((point) => actions.tap(point))
		actions.play()
		// The server view moved on, the board is still playing the step.
		expect(registry.get(serverAtom)!.game.ply).toBe(1)
		expect(registry.get(settledAtom)!.game.ply).toBe(0)
		actions.stepDone()
		expect(registry.get(settledAtom)).toBe(registry.get(serverAtom))
	})

	test("a result shows only once the last step is done", () => {
		const registry = AtomRegistry.make()
		const actions = connectMatch(registry, localSource(defaultSetup, "A"))
		// The settled outcome lags the server by exactly the queue.
		let checked = false
		let plies = 0
		while (registry.get(serverAtom)!.status === "playing" && plies++ < 3000) {
			const turns = legalTurns(registry.get(serverAtom)!.game)
			const turn = turns[plies % turns.length]!
			turn.path.forEach((point) => actions.tap(point))
			actions.play()
			if (registry.get(serverAtom)!.status === "ended") {
				expect(registry.get(settledOutcomeAtom)!.kind).toBe("ongoing")
				checked = true
			}
			actions.stepDone()
		}
		expect(checked).toBe(true)
		expect(registry.get(settledOutcomeAtom)!.kind).not.toBe("ongoing")
	})
})

const registry0 = () => {
	const registry = AtomRegistry.make()
	connectMatch(registry, localSource(defaultSetup, "A"))
	return registry.get(serverAtom)!
}

describe("the computer game", () => {
	test("the player is the human seat, and the other card says Computer and its level", () => {
		for (const locale of LOCALES) {
			inLocale(locale, () => {
				const registry = AtomRegistry.make()
				const actions = connectMatch(registry, botSource(defaultSetup, "A", { delayMs: 60_000 }), {
					bottom: "A",
				})
				const view = registry.get(serverAtom)!
				expect(view.you).toBe("A")
				expect(view.seats.A.name).toBe(m.common_you())
				expect(view.seats.B.name).toBe(
					m.match_computer_level({ level: levelName("easy").toLowerCase() }),
				)
				actions.dispose()
			})
		}
	})
})
