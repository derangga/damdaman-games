import { describe, expect, test } from "bun:test"
import { customRules, legalTurns, presetRules } from "@damdaman/engine"
import type { PointId, PresetName, RulesConfig, Seat } from "@damdaman/engine"
import { AtomRegistry } from "effect/reactivity"
import { localSource } from "../src/match/local-source"
import {
	awayAtom,
	canPlayAtom,
	canUndoAtom,
	connectMatch,
	damLitAtom,
	movedAtom,
	rematchAtom,
	hintsAtom,
	inputBlockedAtom,
	localAtom,
	outcomeAtom,
	selectedAtom,
	serverAtom,
	settledAtom,
	settledResultAtom,
} from "../src/match/store"
import { IllegalDam, IllegalTurn, NotPlaying, RoomId, StaleSeq } from "@damdaman/protocol"
import { MatchEvent } from "../src/match/types"
import type { MatchSource } from "../src/match/types"

const setupOf = (rules: RulesConfig, preset: PresetName | "custom" = "custom") => ({
	rules,
	preset,
})

const open = (rules: RulesConfig, first: Seat = "A") => {
	const registry = AtomRegistry.make()
	const actions = connectMatch(registry, localSource(setupOf(rules), first))
	const server = () => registry.get(serverAtom)!
	return { registry, actions, server }
}

/** A small seeded random generator, so a failing match can be replayed. */
const rng = (seed: number) => () => {
	seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296
	return seed / 4_294_967_296
}

describe("local match", () => {
	for (const preset of ["klasik", "wajib-makan", "raja-terbang"] as const) {
		test(`two players play a ${preset} match to the end`, () => {
			const { registry, actions, server } = open(presetRules(preset, 10))
			const get: typeof registry.get = (atom) => registry.get(atom)
			const random = rng(7)
			let claims = 0
			for (let plies = 0; server().status === "playing"; plies++) {
				expect(plies).toBeLessThan(3000)
				const seat = server().game.turn
				expect(server().you).toBe(seat) // one device: you follow the player to move

				if (get(damLitAtom) && random() < 0.7) {
					const { against, count } = server().game.pendingDam!
					const stones = [...server().game.board].filter(([, s]) => s.seat === against)
					actions.claim(stones.slice(0, count).map(([point]) => point))
					expect(get(damLitAtom)).toBe(false)
					claims++
					actions.stepDone()
					if (server().status !== "playing") {
						break
					}
				}

				const turns = legalTurns(server().game)
				const turn = turns[Math.floor(random() * turns.length)]!
				expect(get(canPlayAtom)).toBe(false)
				turn.path.forEach((point, i) => {
					expect(get(hintsAtom)).toContain(point)
					actions.tap(point)
					const path = turn.path.slice(0, i + 1)
					expect(get(localAtom).path).toEqual(path)
					expect(get(selectedAtom)).toBe(turn.path[0]!)
					// Play is active exactly when the path is a whole legal turn.
					const full = turns.some(
						(t) => t.path.length === path.length && t.path.every((p, j) => p === path[j]),
					)
					expect(get(canPlayAtom)).toBe(full)
				})
				actions.play()

				// The view moved on at once, and input waits for the animation.
				expect(server().game.ply).toBeGreaterThan(0)
				expect(get(localAtom).path).toEqual([])
				expect(get(inputBlockedAtom)).toBe(true)
				expect(get(damLitAtom)).toBe(false) // a claim would be ignored now
				expect(get(hintsAtom)).toEqual([])
				actions.tap(turn.path[0]!)
				expect(get(localAtom).path).toEqual([])
				actions.stepDone()
				expect(get(inputBlockedAtom)).toBe(false)
			}
			expect(get(outcomeAtom)!.kind).not.toBe("ongoing")
			expect(server().seq).toBeGreaterThan(0)
			if (preset === "klasik") {
				expect(claims).toBeGreaterThan(0)
			}
		})
	}
})

describe("building a path", () => {
	test("hints list the stones that can move, then shrink with the path", () => {
		const { registry, actions, server } = open(customRules({ mode: 10 }))
		const starts = new Set(legalTurns(server().game).map((t) => t.path[0]!))
		expect(new Set(registry.get(hintsAtom))).toEqual(starts)
		const [a, b] = [...starts] as [PointId, PointId]
		actions.tap(a)
		expect(registry.get(selectedAtom)).toBe(a)
		expect(registry.get(canUndoAtom)).toBe(true)
		expect(registry.get(canPlayAtom)).toBe(false)
		actions.tap(b) // another stone replaces the start
		expect(registry.get(selectedAtom)).toBe(b)
		actions.tap(b) // the same stone again drops it
		expect(registry.get(selectedAtom)).toBe(null)
		expect(registry.get(canUndoAtom)).toBe(false)
	})

	test("undo removes the last point only", () => {
		const { registry, actions, server } = open(customRules({ mode: 10 }))
		const turn = legalTurns(server().game).find((t) => t.path.length >= 2)!
		turn.path.slice(0, 2).forEach((p) => actions.tap(p))
		expect(registry.get(canPlayAtom)).toBe(true)
		actions.undo()
		expect(registry.get(localAtom).path).toEqual([turn.path[0]!])
		expect(registry.get(canPlayAtom)).toBe(false)
		actions.undo()
		expect(registry.get(localAtom).path).toEqual([])
		actions.undo() // nothing left, no change
		expect(registry.get(localAtom).path).toEqual([])
	})

	test("play does nothing on a partial path", () => {
		const { registry, actions, server } = open(customRules({ mode: 10 }))
		actions.tap(legalTurns(server().game)[0]!.path[0]!)
		actions.play()
		expect(server().seq).toBe(0)
		expect(registry.get(localAtom).queue).toEqual([])
	})
})

describe("the source", () => {
	test("a rejection shows and keeps the path", () => {
		const registry = AtomRegistry.make()
		const real = localSource(setupOf(customRules({ mode: 10 })), "A")
		// A source that turns every turn down, as the Room does with a stale seq.
		const stub: MatchSource = {
			...real,
			submitTurn: () =>
				handler?.(MatchEvent.rejected({ error: new StaleSeq({ expected: 1, got: 0 }) })),
		}
		let handler: Parameters<MatchSource["subscribe"]>[0] | undefined
		const actions = connectMatch(registry, {
			...stub,
			subscribe: (onEvent) => ((handler = onEvent), real.subscribe(onEvent)),
		})
		const turn = legalTurns(registry.get(serverAtom)!.game).find((t) => t.path.length === 2)!
		turn.path.forEach((p) => actions.tap(p))
		actions.play()
		expect(registry.get(localAtom).rejection).toEqual(new StaleSeq({ expected: 1, got: 0 }))
		expect(registry.get(localAtom).pending).toBe(false)
		expect(registry.get(localAtom).path).toEqual(turn.path)
		actions.undo()
		expect(registry.get(localAtom).rejection).toBeNull()
	})

	test("input waits for the source to answer a turn", () => {
		const registry = AtomRegistry.make()
		const real = localSource(setupOf(customRules({ mode: 10 })), "A")
		const sent: Array<ReadonlyArray<PointId>> = []
		// Like the Room: the answer comes later.
		const actions = connectMatch(registry, { ...real, submitTurn: (path) => void sent.push(path) })
		const turn = legalTurns(registry.get(serverAtom)!.game).find((t) => t.path.length === 2)!
		turn.path.forEach((p) => actions.tap(p))
		actions.play()
		actions.play() // a double press sends nothing more
		expect(sent).toEqual([turn.path])
		expect(registry.get(inputBlockedAtom)).toBe(true)
		expect(registry.get(canPlayAtom)).toBe(false)
		actions.undo()
		actions.tap(turn.path[0]!)
		expect(registry.get(localAtom).path).toEqual(turn.path)

		real.submitTurn(sent[0]!) // the answer arrives
		expect(registry.get(localAtom).pending).toBe(false)
		expect(registry.get(localAtom).queue).toHaveLength(1)
		expect(registry.get(inputBlockedAtom)).toBe(true) // the animation still blocks
		actions.stepDone()
		expect(registry.get(inputBlockedAtom)).toBe(false)
	})

	test("a late rejection frees input and keeps the path", () => {
		const registry = AtomRegistry.make()
		const real = localSource(setupOf(customRules({ mode: 10 })), "A")
		let handler!: Parameters<MatchSource["subscribe"]>[0]
		const actions = connectMatch(registry, {
			...real,
			subscribe: (onEvent) => ((handler = onEvent), real.subscribe(onEvent)),
			submitTurn: () => {},
		})
		const turn = legalTurns(registry.get(serverAtom)!.game).find((t) => t.path.length === 2)!
		turn.path.forEach((p) => actions.tap(p))
		actions.play()
		expect(registry.get(localAtom).pending).toBe(true)
		handler(MatchEvent.rejected({ error: new NotPlaying({ status: "ended" }) }))
		expect(registry.get(localAtom).pending).toBe(false)
		expect(registry.get(localAtom).path).toEqual(turn.path)
		expect(registry.get(canPlayAtom)).toBe(true)
	})

	test("the local source turns down a bad path and a claim with no DAM pending", () => {
		const events: Array<MatchEvent> = []
		const source = localSource(setupOf(customRules({ mode: 10 })), "A")
		source.subscribe((e) => events.push(e))
		source.submitTurn(["a1", "a2"] as unknown as Array<PointId>)
		source.claimDam([])
		expect(events.map((e) => e._tag)).toEqual(["snapshot", "rejected", "rejected"])
		expect(events.slice(1)).toEqual([
			MatchEvent.rejected({ error: new IllegalTurn({ reason: "not_your_stone" }) }),
			MatchEvent.rejected({ error: new IllegalDam({ reason: "no_pending_dam" }) }),
		])
	})

	test("DAM lights up for the player who did not miss, and goes out on a move", () => {
		const { registry, actions, server } = open(customRules({ mode: 10, damPenalty: 1 }))
		// Play random turns until a capture is missed (klasik rules do not force captures).
		const random = rng(3)
		for (let i = 0; i < 300 && !registry.get(damLitAtom) && server().status === "playing"; i++) {
			const turns = legalTurns(server().game)
			const turn = turns[Math.floor(random() * turns.length)]!
			turn.path.forEach((p) => actions.tap(p))
			actions.play()
			actions.stepDone()
		}
		expect(registry.get(damLitAtom)).toBe(true)
		const { against } = server().game.pendingDam!
		expect(server().you).not.toBe(against)
		const turn = legalTurns(server().game)[0]!
		turn.path.forEach((p) => actions.tap(p))
		actions.play()
		expect(registry.get(damLitAtom)).toBe(false)
	})
})

describe("an updated view", () => {
	test("a draw offer keeps the half-built path and the animation queue", () => {
		const registry = AtomRegistry.make()
		const source = localSource(setupOf(presetRules("klasik", 10)), "A")
		let emit: (event: MatchEvent) => void = () => {}
		const actions = connectMatch(registry, {
			...source,
			subscribe: (onEvent) => {
				emit = onEvent
				return source.subscribe(onEvent)
			},
		})
		const view = registry.get(serverAtom)!
		const turns = legalTurns(view.game)
		const turn = turns[0]!
		// The opponent's hop is still playing, and this player has started a path.
		emit(
			MatchEvent.played({
				view,
				step: { kind: "turn", seat: "B", path: turn.path, captured: [], promoted: false },
			}),
		)
		registry.update(localAtom, (local) => ({ ...local, path: [turn.path[0]!] }))
		const before = registry.get(localAtom)

		const offered = { ...view, seq: view.seq + 1, drawOffer: "B" as const }
		emit(MatchEvent.updated({ view: offered }))
		expect(registry.get(serverAtom)).toBe(offered)
		expect(registry.get(localAtom)).toEqual(before)
		expect(registry.get(localAtom).queue).toHaveLength(1)
		expect(registry.get(localAtom).path).toEqual([turn.path[0]!])
		expect(registry.get(settledAtom)).toBe(view) // held back while the queue plays

		actions.stepDone()
		expect(registry.get(settledAtom)).toBe(offered) // follows when the queue drains

		// With nothing animating, the settled view follows at once and the path is still kept.
		const ended = { ...offered, seq: offered.seq + 1, status: "ended" as const, drawOffer: null }
		emit(MatchEvent.updated({ view: ended }))
		expect(registry.get(settledAtom)).toBe(ended)
		expect(registry.get(localAtom).path).toEqual([turn.path[0]!])
	})
})

describe("presence and a Room end the engine did not decide", () => {
	/** A store on a source that only hands over its `emit`. */
	const rig = () => {
		const registry = AtomRegistry.make()
		let emit: (event: MatchEvent) => void = () => {}
		const source: MatchSource = {
			subscribe: (onEvent) => {
				emit = onEvent
				return () => {}
			},
			submitTurn: () => {},
			claimDam: () => {},
			rematch: () => {},
			leave: () => {},
			resign: () => {},
			offerDraw: () => {},
			answerDraw: () => {},
			present: () => {},
		}
		connectMatch(registry, source)
		return { registry, emit: (event: MatchEvent) => emit(event) }
	}

	const snapshotView = () => {
		const registry = AtomRegistry.make()
		connectMatch(registry, localSource(setupOf(presetRules("klasik", 10)), "A"))
		return registry.get(serverAtom)!
	}

	test("an away seat shows in the settled view with its deadline, and back clears it", () => {
		const { registry, emit } = rig()
		const view = snapshotView()
		emit(MatchEvent.snapshot({ view }))
		const away = {
			...view,
			seq: 1,
			seats: { ...view.seats, B: { ...view.seats.B, connected: false } },
		}
		emit(MatchEvent.presence({ view: away, seat: "B", reconnectDeadline: 5000 }))
		expect(registry.get(settledAtom)!.seats.B.connected).toBe(false)
		expect(registry.get(awayAtom)).toEqual({ A: null, B: 5000 })
		const back = { ...view, seq: 2 }
		emit(MatchEvent.presence({ view: back, seat: "B", reconnectDeadline: null }))
		expect(registry.get(settledAtom)!.seats.B.connected).toBe(true)
		expect(registry.get(awayAtom)).toEqual({ A: null, B: null })
	})

	test("a match that ended before this client connected has no result, only 'over'", () => {
		const { registry, emit } = rig()
		const view = snapshotView()
		emit(MatchEvent.snapshot({ view: { ...view, seq: 1, status: "ended" } }))
		expect(registry.get(settledResultAtom)).toEqual({ kind: "over" })
	})

	test("a timeout is the result of the settled match, and a snapshot after it keeps it", () => {
		const { registry, emit } = rig()
		const view = snapshotView()
		emit(MatchEvent.snapshot({ view }))
		expect(registry.get(settledResultAtom)).toBeNull()
		const result = { kind: "win", winner: "B", reason: "timeout" } as const
		emit(MatchEvent.ended({ view: { ...view, seq: 1, status: "ended" }, result }))
		expect(registry.get(settledResultAtom)).toEqual(result)
		emit(MatchEvent.snapshot({ view: { ...view, seq: 1, status: "ended" } }))
		expect(registry.get(settledResultAtom)).toEqual(result)
	})
})

describe("rematch", () => {
	const sourceWithCalls = () => {
		const registry = AtomRegistry.make()
		let emit: (event: MatchEvent) => void = () => {}
		const calls: Array<string> = []
		const actions = connectMatch(registry, {
			subscribe: (onEvent) => {
				emit = onEvent
				return () => {}
			},
			submitTurn: () => {},
			claimDam: () => {},
			rematch: () => void calls.push("rematch"),
			leave: () => void calls.push("leave"),
			resign: () => {},
			offerDraw: () => {},
			answerDraw: () => {},
			present: () => {},
		})
		return { registry, actions, calls, emit: (event: MatchEvent) => emit(event) }
	}

	test("starts with nobody ready and no deadline", () => {
		const { registry } = sourceWithCalls()
		expect(registry.get(rematchAtom)).toEqual({ ready: [], deadline: null, closed: false })
		expect(registry.get(movedAtom)).toBeNull()
	})

	test("rematch events fill the atom, and a closed window stays closed", () => {
		const { registry, emit } = sourceWithCalls()
		emit(MatchEvent.rematch({ ready: ["A"], deadline: 5000, closed: false }))
		expect(registry.get(rematchAtom)).toEqual({ ready: ["A"], deadline: 5000, closed: false })
		emit(MatchEvent.rematchClosed())
		expect(registry.get(rematchAtom)).toEqual({ ready: ["A"], deadline: 5000, closed: true })
		// The state that follows a reconnect says "open" again, but the Room has said it is over.
		emit(MatchEvent.rematch({ ready: ["A"], deadline: 5000, closed: false }))
		expect(registry.get(rematchAtom).closed).toBe(true)
	})

	test("moved sets the new room", () => {
		const { registry, emit } = sourceWithCalls()
		const roomId = RoomId.make(`rm_${"n".repeat(26)}`)
		emit(MatchEvent.moved({ roomId }))
		expect(registry.get(movedAtom)).toBe(roomId)
	})

	test("the actions ask the source, and connecting again clears the rematch", () => {
		const { registry, actions, calls, emit } = sourceWithCalls()
		actions.rematch()
		actions.leave()
		expect(calls).toEqual(["rematch", "leave"])
		emit(MatchEvent.rematch({ ready: ["A", "B"], deadline: 5000, closed: false }))
		connectMatch(registry, localSource(setupOf(presetRules("klasik", 10)), "A"))
		expect(registry.get(rematchAtom)).toEqual({ ready: [], deadline: null, closed: false })
	})
})
