import { pointId, positionKey, presetRules } from "@damdaman/engine"
import type { GameState, PointId } from "@damdaman/engine"
import { CLOCK } from "@damdaman/protocol"
import { m } from "../paraglide/messages.js"
import type { Lesson, PlayerStep, ReplyStep } from "./lesson"

const p = pointId

/** The lesson's position on the Klasik 16 rules, counted once like the engine's own opening. */
export const startState = (lesson: Lesson): GameState => {
	const state: GameState = {
		rules: presetRules("klasik", 16),
		board: new Map(lesson.stones.map((s) => [s.point, { seat: s.seat, king: s.king }])),
		turn: lesson.turn,
		pendingDam: null,
		quietMoves: 0,
		positions: new Map(),
		ply: 0,
	}
	return { ...state, positions: new Map([[positionKey(state), 1]]) }
}

const stone = (x: number, y: number, seat: "A" | "B") => ({ point: p(x, y), seat, king: false })

/** A turn from `from` to `to` through the jumped landings `via`. The ring and arrow follow the path. */
const turn = (
	text: () => string,
	from: PointId,
	to: PointId,
	...via: Array<PointId>
): PlayerStep => ({
	kind: "turn",
	path: [from, ...via, to],
	text,
	guide: { ring: from, arrow: [from, to] },
})

const reply = (...path: Array<PointId>): ReplyStep => ({ kind: "reply", path })

export const LESSONS: ReadonlyArray<Lesson> = [
	{
		title: m.tutorial_l1_title,
		stones: [stone(2, 2, "A"), stone(1, 5, "B"), stone(4, 6, "B")],
		turn: "A",
		steps: [
			turn(m.tutorial_l1_forward, p(2, 2), p(2, 3)),
			reply(p(4, 6), p(4, 5)),
			turn(m.tutorial_l1_sideways, p(2, 3), p(1, 3)),
			reply(p(1, 5), p(1, 4)),
			{
				kind: "refused",
				path: [p(1, 3), p(1, 2)],
				text: m.tutorial_l1_backward,
				guide: { ring: p(1, 3), arrow: [p(1, 3), p(1, 2)] },
			},
			turn(m.tutorial_l1_capture, p(1, 3), p(1, 5)),
		],
		done: m.tutorial_l1_done,
	},
	{
		title: m.tutorial_l2_title,
		stones: [stone(2, 2, "A"), stone(2, 3, "B"), stone(2, 5, "B"), stone(4, 6, "B")],
		turn: "A",
		steps: [turn(m.tutorial_l2_jump, p(2, 2), p(2, 6), p(2, 4))],
		done: m.tutorial_l2_done,
	},
	{
		title: m.tutorial_l3_title,
		stones: [
			stone(0, 2, "A"),
			stone(2, 2, "A"),
			stone(0, 4, "B"),
			stone(4, 6, "B"),
			stone(3, 6, "B"),
			stone(3, 7, "B"),
			stone(1, 6, "B"),
		],
		turn: "A",
		steps: [
			turn(m.tutorial_l3_step, p(0, 2), p(0, 3)),
			// B steps instead of capturing 0,4 over 0,3, so the player may call DAM.
			reply(p(4, 6), p(4, 5)),
			{
				kind: "dam",
				text: m.tutorial_l3_claim,
				guide: { ring: p(0, 4), arrow: [p(0, 4), p(0, 2)] },
			},
		],
		done: m.tutorial_l3_done,
	},
	{
		title: m.tutorial_l4_title,
		stones: [stone(2, 7, "A"), stone(0, 6, "B"), stone(4, 6, "B")],
		turn: "A",
		steps: [
			turn(m.tutorial_l4_promote, p(2, 7), p(2, 8)),
			reply(p(0, 6), p(0, 5)),
			turn(m.tutorial_l4_slide, p(2, 8), p(2, 5)),
		],
		done: () =>
			m.tutorial_l4_done({ minutes: CLOCK.bankSeconds / 60, increment: CLOCK.incrementSeconds }),
	},
]
