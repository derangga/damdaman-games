import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test"
import { pointId } from "@damdaman/engine"
import { MatchEvent } from "../src/match/types"
import type { MatchView } from "../src/match/types"
import type { Progress } from "../src/tutorial/lesson"
import { LESSONS } from "../src/tutorial/lessons"
import { tutorialSource } from "../src/tutorial/source"

const p = pointId
const [lesson1, , lesson3] = LESSONS

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

const open = (lesson = lesson1!) => {
	const source = tutorialSource(lesson)
	const events: Array<MatchEvent> = []
	const steps: Array<Progress> = []
	const stop = source.subscribe((event) => events.push(event))
	source.progress((progress) => steps.push(progress))
	const views = () => events.flatMap((event) => ("view" in event ? [event.view] : []))
	const last = (): MatchView => views().at(-1)!
	const rejection = () => {
		const event = events.at(-1)
		return event && MatchEvent.$is("rejected")(event) ? event.error : null
	}
	return { source, events, steps, stop, views, last, rejection }
}

describe("tutorial source", () => {
	test("starts on the lesson's position with the player as seat A", () => {
		const { last, steps } = open()
		expect(last().you).toBe("A")
		expect(last().game.board.get(p(2, 2))?.seat).toBe("A")
		expect(last().game.board.size).toBe(3)
		expect(steps[0]).toMatchObject({ step: { kind: "turn" }, hint: false })
	})

	test("a scripted move plays, then the reply 600 ms later", () => {
		const { source, last, steps } = open()
		source.submitTurn([p(2, 2), p(2, 3)])
		// Seat A stays the player right after its own move, so B's stones are not the player's.
		expect(last().you).toBe("A")
		expect(last().game.turn).toBe("B")
		expect(last().game.board.has(p(4, 6))).toBe(true)
		// The card keeps its text while the reply is pending.
		expect(steps.at(-1)?.step?.kind).toBe("turn")
		jest.advanceTimersByTime(599)
		expect(last().game.board.has(p(4, 6))).toBe(true)
		jest.advanceTimersByTime(1)
		expect(last().game.board.has(p(4, 5))).toBe(true)
		expect(last().you).toBe("A")
		expect(last().game.turn).toBe("A")
		expect(steps.at(-1)?.step).toMatchObject({ kind: "turn", path: [p(2, 3), p(1, 3)] })
	})

	test("a legal move that is not the scripted one gives a snapshot of the same view and a hint", () => {
		const { source, events, last, steps } = open()
		const before = last()
		const count = events.length
		source.submitTurn([p(2, 2), p(1, 2)])
		expect(events).toHaveLength(count + 1)
		expect(events.at(-1)).toEqual(MatchEvent.snapshot({ view: before }))
		expect(last().game).toBe(before.game)
		expect(steps.at(-1)).toMatchObject({ step: { kind: "turn" }, hint: true })
		jest.advanceTimersByTime(2000)
		expect(last()).toBe(before)
		// The scripted step clears the hint.
		source.submitTurn([p(2, 2), p(2, 3)])
		expect(steps.at(-1)?.hint).toBe(false)
	})

	test("a move the engine refuses is the engine's rejection", () => {
		const { source, rejection } = open()
		source.submitTurn([p(2, 2), p(4, 4)])
		expect(rejection()).toMatchObject({ reason: "bad_path" })
	})

	test("unsubscribing before the reply cancels it", () => {
		const { source, stop, views } = open()
		source.submitTurn([p(2, 2), p(2, 3)])
		const count = views().length
		stop()
		jest.advanceTimersByTime(5000)
		expect(views()).toHaveLength(count)
	})

	test("a backward step is rejected by the engine, then the lesson goes on", () => {
		const { source, rejection, steps } = open()
		source.submitTurn([p(2, 2), p(2, 3)])
		jest.advanceTimersByTime(600)
		source.submitTurn([p(2, 3), p(1, 3)])
		jest.advanceTimersByTime(600)
		expect(steps.at(-1)?.step?.kind).toBe("refused")
		source.submitTurn([p(1, 3), p(1, 2)])
		expect(rejection()).toMatchObject({ reason: "backward_step" })
		expect(steps.at(-1)?.step).toMatchObject({ kind: "turn", path: [p(1, 3), p(1, 5)] })
		source.submitTurn([p(1, 3), p(1, 5)])
		expect(steps.at(-1)?.step).toBeNull()
	})

	test("moves while the reply is pending do nothing", () => {
		const { source, last } = open()
		source.submitTurn([p(2, 2), p(2, 3)])
		const view = last()
		source.submitTurn([p(4, 6), p(3, 6)]) // B's stone, B's turn: not the player's to move
		expect(last().game).toBe(view.game)
	})

	test("the DAM lesson: the claim goes to the engine and ends the lesson", () => {
		const { source, last, steps } = open(lesson3)
		source.submitTurn([p(0, 2), p(0, 3)])
		jest.advanceTimersByTime(600)
		expect(last().game.pendingDam).toEqual({ against: "B", count: 3 })
		expect(steps.at(-1)?.step?.kind).toBe("dam")
		source.claimDam([p(3, 6)]) // wrong count: rejected, the step stays
		expect(steps.at(-1)?.step?.kind).toBe("dam")
		source.claimDam([p(3, 6), p(3, 7), p(1, 6)])
		expect(last().game.pendingDam).toBeNull()
		expect(steps.at(-1)?.step).toBeNull()
	})

	test("a finished lesson ends the view, so the board offers no more moves", () => {
		const { source, events, last } = open(lesson3)
		source.submitTurn([p(0, 2), p(0, 3)])
		jest.advanceTimersByTime(600)
		expect(last().status).toBe("playing")
		source.claimDam([p(3, 6), p(3, 7), p(1, 6)])
		// After DAM the engine still has seat A to move, but the lesson is over.
		expect(last().game.turn).toBe("A")
		expect(last().status).toBe("ended")
		expect(events.at(-1) && MatchEvent.$is("updated")(events.at(-1)!)).toBe(true)
	})

	test("resign, draw and rematch do nothing", () => {
		const { source, events } = open()
		const count = events.length
		source.resign()
		source.offerDraw()
		source.answerDraw(true)
		source.rematch()
		source.leave()
		expect(events).toHaveLength(count)
	})
})
