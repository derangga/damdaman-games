import { describe, expect, test } from "bun:test"
import { legalTurns, pointId, presetRules } from "@damdaman/engine"
import { AtomRegistry } from "effect/reactivity"
import { watchMatchSounds } from "../src/audio/match-sounds"
import type { PlayOptions } from "../src/audio/engine"
import { localSource } from "../src/match/local-source"
import { connectMatch, serverAtom } from "../src/match/store"

type Played = [name: string, options: PlayOptions | undefined]

const open = (bottom: "A" | "B" = "A") => {
	const registry = AtomRegistry.make()
	const played: Array<Played> = []
	const play = (name: string, options?: PlayOptions) => void played.push([name, options])
	const setup = { rules: presetRules("klasik", 10), preset: "klasik" as const }
	const actions = connectMatch(registry, localSource(setup, "A"), { bottom, play })
	const turn = () => {
		const game = registry.get(serverAtom)!.game
		return legalTurns(game).find((candidate) => candidate.path.length === 2)!
	}
	return { registry, actions, played, turn }
}

describe("sounds of the match store", () => {
	test("lifting a stone plays Select at normal pitch, panned by where the stone sits", () => {
		const { actions, played, turn } = open("A")
		const [start] = turn().path
		actions.tap(start!)
		const [name, options] = played[0]!
		expect(name).toBe("select")
		expect(options?.rate).toBe(1)
		expect(options?.pan).toBe(-(Number(start!.split(",")[0]) / 2 - 1))
	})

	test("each landing point plays Select one semitone higher, and undo one lower", () => {
		const { actions, played, turn } = open()
		const [start, landing] = turn().path
		actions.tap(start!)
		actions.tap(landing!)
		actions.undo()
		expect(played.map(([name, options]) => [name, options?.rate])).toEqual([
			["select", 1],
			["select", 1.06],
			["select", 1], // undo back to the start point
		])
	})

	test("undo of the start point puts the stone down without a sound", () => {
		const { actions, played, turn } = open()
		actions.tap(turn().path[0]!)
		actions.undo()
		expect(played).toHaveLength(1)
	})

	test("a tap that goes nowhere while a stone is lifted plays Invalid, and a tap with nothing lifted is silent", () => {
		const { actions, played, turn } = open()
		actions.tap(pointId(2, 4)) // the middle point is empty at the start and no stone is lifted
		expect(played).toEqual([])
		actions.tap(turn().path[0]!)
		actions.tap(pointId(2, 4))
		expect(played.map(([name]) => name)).toEqual(["select", "invalid"])
	})

	test("deselecting by tapping the stone again is silent", () => {
		const { actions, played, turn } = open()
		const [start] = turn().path
		actions.tap(start!)
		actions.tap(start!)
		expect(played).toHaveLength(1)
	})
})

describe("watchMatchSounds", () => {
	const play = (reduced: boolean) => {
		const { registry, actions, turn } = open()
		const played: Array<[string, number | undefined]> = []
		const stop = watchMatchSounds(registry, {
			reduced: () => reduced,
			bottom: () => "A",
			play: (name, options) => void played.push([name, options?.at]),
			random: () => 0.5,
		})
		const { path } = turn()
		for (const point of path) {
			actions.tap(point)
		}
		actions.play()
		return { played, stop }
	}

	test("a step that reaches the head of the queue plays its sounds on the audio clock", () => {
		const { played, stop } = play(false)
		expect(played).toEqual([
			["slide", 0],
			["land", 0.2],
		])
		stop()
	})

	test("with reduced motion the sounds still play, on the crossfade's clock", () => {
		const { played, stop } = play(true)
		expect(played).toEqual([
			["slide", 0],
			["land", 0.12],
		])
		stop()
	})
})
