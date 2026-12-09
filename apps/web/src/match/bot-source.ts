import type { GameState, PointId, Seat } from "@damdaman/engine"
import { m } from "../paraglide/messages.js"
import { chooseDam, chooseTurn } from "./bot"
import type { Level } from "./bot"
import { localSource } from "./local-source"
import type { MatchEvent, MatchSetup, MatchSource } from "./types"

const NAMES: Record<Level, () => string> = {
	easy: m.bot_level_easy,
	medium: m.bot_level_medium,
	hard: m.bot_level_hard,
}

/** The level's name for the current language, such as "Hard". */
export const levelName = (level: Level): string => NAMES[level]()

/**
 * One human against the computer, on one device. Wraps `localSource`, so nothing reaches the Worker. `you` is always
 * the human's seat. The bot waits `delayMs` before it moves, so the board has time to animate the human's turn.
 * `level` sets how well it plays, and shows on its card.
 */
export const botSource = (
	setup: MatchSetup,
	human: Seat,
	{
		level = "easy",
		random = Math.random,
		delayMs = 500,
	}: { level?: Level; random?: () => number; delayMs?: number } = {},
): MatchSource => {
	const bot: Seat = human === "A" ? "B" : "A"
	const inner = localSource(setup, random() < 0.5 ? "A" : "B")
	let game: GameState | undefined
	let ended = false
	let timer: ReturnType<typeof setTimeout> | undefined
	let acting = false
	// Set by unsubscribe. A claim emits synchronously, so a subscriber can leave before the bot's turn is played.
	let stopped = false

	const play = () => {
		timer = undefined
		if (!game || stopped) {
			return
		}
		// The bot's own events come back through `subscribe`: `acting` keeps them from scheduling another move.
		acting = true
		try {
			if (game.pendingDam?.against === human) {
				inner.claimDam(chooseDam(game, random, level))
			}
			const turn = game && !stopped ? chooseTurn(level, game, random) : undefined
			if (turn) {
				inner.submitTurn(turn.path)
			}
		} finally {
			acting = false
		}
	}

	const withYou = (event: MatchEvent): MatchEvent => {
		if (!("view" in event)) {
			return event
		}
		game = event.view.game
		ended = event.view.status !== "playing"
		const you = { ...event.view.seats[human], name: m.common_you() }
		const computer = {
			...event.view.seats[bot],
			name: m.match_computer_level({ level: levelName(level).toLowerCase() }),
		}
		const seats = human === "A" ? { A: you, B: computer } : { A: computer, B: you }
		return { ...event, view: { ...event.view, seats, you: human } }
	}

	return {
		...inner,
		subscribe: (onEvent) => {
			stopped = false
			const stop = inner.subscribe((event) => {
				const out = withYou(event)
				onEvent(out)
				if (!acting && !ended && game?.turn === bot && timer === undefined) {
					timer = setTimeout(play, delayMs)
				}
			})
			return () => {
				stopped = true
				clearTimeout(timer)
				timer = undefined
				stop()
			}
		},
		// `localSource` plays for whoever is to move, so the human's input counts only on the human's turn.
		submitTurn: (path: ReadonlyArray<PointId>) => {
			if (ended || game?.turn === human) {
				inner.submitTurn(path)
			}
		},
		claimDam: (points: ReadonlyArray<PointId>) => {
			if (ended || game?.turn === human) {
				inner.claimDam(points)
			}
		},
	}
}
