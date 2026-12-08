import { customRules, initialState, pointId, presetRules } from "@damdaman/engine"
import type { Mode, PointId, PresetName, RulesConfig, Seat } from "@damdaman/engine"
import { CLOCK } from "@damdaman/protocol"
import { m } from "../paraglide/messages.js"
import { choiceText, DAM_PENALTIES, KINGS, MODES, PROMOTIONS } from "../rule-choices"
import type { PlacedStone } from "../ui/mini-board"

/**
 * What the rules page says, as data, so a test can check it against the engine. The numbers and the preset changes
 * come from `customRules`, `presetRules` and `CLOCK`. The labels are the messages Setup shows.
 */

const DEFAULTS = customRules()

/** Stones one player starts with: the engine's start position, counted. */
const stonesPerPlayer = (mode: Mode) =>
	[...initialState(customRules({ mode }), "A").board.values()].filter((s) => s.seat === "A").length

// Every option the player can set per match, in the order Setup lists them.
const FIELDS = [
	"backwardMove",
	"mustCapture",
	"mustContinueJump",
	"damPenalty",
	"king",
	"promotionTarget",
	"drawAfterQuietMoves",
] as const satisfies ReadonlyArray<keyof RulesConfig>

export type Field = (typeof FIELDS)[number]

const LABELS: Record<Field, () => string> = {
	backwardMove: m.setup_opt_backward,
	mustCapture: m.setup_opt_must_capture,
	mustContinueJump: m.setup_opt_must_jump,
	damPenalty: m.setup_opt_dam_penalty,
	king: m.setup_opt_king,
	promotionTarget: m.setup_opt_promotion,
	drawAfterQuietMoves: m.setup_opt_draw_after,
}

const onOff = (value: boolean) => (value ? m.rules_on() : m.rules_off())

const valuesOf = (rules: RulesConfig): Record<Field, string> => ({
	backwardMove: onOff(rules.backwardMove),
	mustCapture: onOff(rules.mustCapture),
	mustContinueJump: onOff(rules.mustContinueJump),
	damPenalty: choiceText(DAM_PENALTIES, rules.damPenalty),
	king: choiceText(KINGS, rules.king),
	promotionTarget: choiceText(PROMOTIONS, rules.promotionTarget),
	drawAfterQuietMoves: String(rules.drawAfterQuietMoves),
})

/** The options a preset sets differently from the defaults of the same board, each as "label: value". */
export const presetChanges = (name: PresetName, mode: Mode) => {
	const rules = presetRules(name, mode)
	const base = customRules({ mode })
	const values = valuesOf(rules)
	return FIELDS.flatMap((field) =>
		rules[field] === base[field] ? [] : [{ field, text: `${LABELS[field]()}: ${values[field]}` }],
	)
}

export type OptionRow = {
	label: string
	help: string
	/** The values the player can pick, or none for a switch or a number. */
	choices: ReadonlyArray<string>
	/** The default, or null where it depends on the board. */
	fallback: string | null
}

/** Every option of Setup in plain words: the label and the values are Setup's messages, the help is only here. */
export const optionRows = (): ReadonlyArray<OptionRow> => {
	const defaults = valuesOf(DEFAULTS)
	const row = (
		field: Field,
		help: string,
		choices: ReadonlyArray<string> = [],
		fallback: string | null = defaults[field],
	): OptionRow => ({ label: LABELS[field](), help, choices, fallback })
	return [
		{
			label: m.setup_stones_legend(),
			help: m.rules_opt_stones_help(),
			choices: MODES.map(
				({ mode, line }) => `${m.stones_count({ count: stonesPerPlayer(mode) })}: ${line()}`,
			),
			fallback: m.stones_count({ count: stonesPerPlayer(DEFAULTS.mode) }),
		},
		row("backwardMove", m.rules_opt_backward_help()),
		row("mustCapture", m.rules_opt_must_capture_help()),
		row("mustContinueJump", m.rules_opt_must_jump_help()),
		row(
			"damPenalty",
			m.rules_opt_dam_penalty_help(),
			DAM_PENALTIES.map((choice) => choice.label()),
		),
		row(
			"king",
			m.rules_opt_king_help(),
			KINGS.map((choice) => choice.label()),
		),
		row(
			"promotionTarget",
			m.rules_opt_promotion_help(),
			PROMOTIONS.map((choice) => choice.label()),
			null,
		),
		row("drawAfterQuietMoves", m.rules_opt_draw_after_help()),
	]
}

const stone = (x: number, y: number, seat: Seat, king = false): PlacedStone => ({
	point: pointId(x, y),
	seat,
	king,
})
const path = (...points: ReadonlyArray<readonly [number, number]>): ReadonlyArray<PointId> =>
	points.map(([x, y]) => pointId(x, y))

export type Board = {
	mode: Mode
	/** `true` is the start position. */
	stones: true | ReadonlyArray<PlacedStone>
	path?: ReadonlyArray<PointId>
}

/** A picture of the rules: boards drawn from the engine's points, and the sentence that says what they show. White (B) moves, red (A) answers. */
export type Figure = { boards: ReadonlyArray<Board>; caption: () => string }

export const FIGURES = {
	start: {
		boards: [
			{ mode: 16, stones: true },
			{ mode: 10, stones: true },
		],
		caption: m.rules_pic_start,
	},
	step: {
		boards: [
			{
				mode: 10,
				stones: [
					stone(1, 5, "B"),
					stone(2, 5, "B"),
					stone(3, 5, "B"),
					stone(1, 3, "A"),
					stone(2, 3, "A"),
					stone(3, 3, "A"),
				],
				path: path([2, 5], [2, 4]),
			},
		],
		caption: m.rules_pic_step,
	},
	capture: {
		boards: [
			{
				mode: 10,
				stones: [
					stone(1, 6, "B"),
					stone(2, 5, "B"),
					stone(3, 6, "B"),
					stone(2, 4, "A"),
					stone(1, 2, "A"),
					stone(3, 2, "A"),
				],
				path: path([2, 5], [2, 3]),
			},
		],
		caption: m.rules_pic_capture,
	},
	multi: {
		boards: [
			{
				mode: 10,
				stones: [
					stone(1, 6, "B"),
					stone(2, 6, "B"),
					stone(3, 6, "B"),
					stone(2, 5, "A"),
					stone(3, 3, "A"),
				],
				path: path([2, 6], [2, 4], [4, 2]),
			},
		],
		caption: m.rules_pic_multi,
	},
	dam: {
		boards: [
			{
				mode: 10,
				stones: [
					stone(0, 5, "B"),
					stone(2, 5, "B"),
					stone(3, 6, "B"),
					stone(2, 4, "A"),
					stone(4, 3, "A"),
				],
				// The move white plays instead of the jump 2,5 to 2,3 that it could make.
				path: path([0, 5], [0, 4]),
			},
		],
		caption: m.rules_pic_dam,
	},
	king: {
		boards: [
			{
				mode: 16,
				stones: [stone(2, 0, "B", true), stone(2, 6, "B"), stone(1, 3, "A"), stone(3, 3, "A")],
				path: path([2, 0], [2, 3]),
			},
		],
		caption: m.rules_pic_king,
	},
} satisfies Record<string, Figure>

export const STEPS: ReadonlyArray<{
	id: string
	title: () => string
	body: () => string
	figure?: Figure
}> = [
	{
		id: "setup",
		title: m.rules_step_setup_title,
		body: () =>
			m.rules_step_setup({
				full: stonesPerPlayer(16),
				small: stonesPerPlayer(10),
				minutes: CLOCK.bankSeconds / 60,
				increment: CLOCK.incrementSeconds,
			}),
		figure: FIGURES.start,
	},
	{
		id: "move",
		title: m.rules_step_move_title,
		body: m.rules_step_move,
		figure: FIGURES.step,
	},
	{
		id: "capture",
		title: m.rules_step_capture_title,
		body: m.rules_step_capture,
		figure: FIGURES.capture,
	},
	{
		id: "multi",
		title: m.rules_step_multi_title,
		body: m.rules_step_multi,
		figure: FIGURES.multi,
	},
	{
		id: "dam",
		title: m.rules_step_dam_title,
		body: () => m.rules_step_dam({ count: DEFAULTS.damPenalty }),
		figure: FIGURES.dam,
	},
	{
		id: "king",
		title: m.rules_step_king_title,
		body: m.rules_step_king,
		figure: FIGURES.king,
	},
	{
		id: "win",
		title: m.rules_step_win_title,
		body: () => m.rules_step_win(),
	},
]
