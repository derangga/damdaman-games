import { legalTurns } from "@damdaman/engine"
import type { PointId } from "@damdaman/engine"
import { defaultSetup, localSource } from "../match/local-source"
import { MatchEvent } from "../match/types"
import type { MatchView } from "../match/types"
import type { Lesson, PlayerStep, Progress, ReplyStep, Step, TutorialSource } from "./lesson"
import { startState } from "./lessons"

/** How long the opponent thinks before the scripted reply. */
const REPLY_MS = 600

const isReply = (step: Step): step is ReplyStep => step.kind === "reply" || step.kind === "replyDam"

const samePath = (a: ReadonlyArray<PointId>, b: ReadonlyArray<PointId>) =>
	a.length === b.length && a.every((id, i) => id === b[i])

/** `localSource` on the lesson's position, with the lesson's steps checked before the engine sees a move. The player is always seat A. */
export const tutorialSource = (lesson: Lesson): TutorialSource => {
	const inner = localSource(defaultSetup, lesson.turn, startState(lesson))
	const outs = new Set<(event: MatchEvent) => void>()
	const watchers = new Set<(progress: Progress) => void>()
	let latest: MatchView | null = null
	let timer: ReturnType<typeof setTimeout> | null = null
	let index = 0 // the step to play next
	let done = false // every step is played

	/**
	 * The view as the player sees it. Without `you`, the player would be whoever is to move, and B's stones would be the
	 * player's during the reply gap. A finished lesson is `ended`, so the board offers no moves the card has no Play for.
	 */
	const asPlayer = (event: MatchEvent): MatchEvent =>
		"view" in event
			? { ...event, view: { ...event.view, you: "A", status: done ? "ended" : event.view.status } }
			: event

	/** The player step at `i`, or null: past the end, or the opponent's turn to reply. */
	const playerAt = (i: number): PlayerStep | null => {
		const step = lesson.steps[i]
		return step && !isReply(step) ? step : null
	}
	let progress: Progress = { step: playerAt(0), hint: false }
	const publish = (next: Progress) => {
		progress = next
		watchers.forEach((watch) => watch(progress))
		if (index >= lesson.steps.length && !done && latest) {
			done = true
			const ended = asPlayer(MatchEvent.updated({ view: latest }))
			if ("view" in ended) {
				latest = ended.view
			}
			outs.forEach((out) => out(ended))
		}
	}

	/** Moves past the step just played. A scripted reply follows after a pause, with the card still on `played`. */
	const advance = (played: PlayerStep) => {
		index += 1
		const next = lesson.steps[index]
		if (!next || !isReply(next)) {
			return publish({ step: playerAt(index), hint: false })
		}
		publish({ step: played, hint: false })
		timer = setTimeout(() => {
			timer = null
			if (next.kind === "reply") {
				inner.submitTurn(next.path)
			} else {
				inner.claimDam(next.points)
			}
			index += 1
			publish({ step: playerAt(index), hint: false })
		}, REPLY_MS)
	}

	/** Runs `play` on the inner source, and says whether the engine took it: only a taken move bumps `seq`. */
	const accepted = (play: () => void) => {
		const before = latest?.seq
		play()
		return latest?.seq !== before
	}

	/** Puts the stone back: the same view again, so the store sees no rule error. */
	const snapshot = (view: MatchView) => outs.forEach((out) => out(MatchEvent.snapshot({ view })))

	return {
		subscribe: (onEvent) => {
			outs.add(onEvent)
			const stop = inner.subscribe((event) => {
				const out = asPlayer(event)
				if ("view" in out) {
					latest = out.view
				}
				onEvent(out)
			})
			return () => {
				outs.delete(onEvent)
				if (timer) {
					clearTimeout(timer)
					timer = null
				}
				stop()
			}
		},
		submitTurn: (path) => {
			const step = playerAt(index)
			if (!latest) {
				return
			}
			if (!step) {
				return snapshot(latest) // the reply is pending, or the lesson is done
			}
			if (step.kind === "turn" && samePath(step.path, path)) {
				if (accepted(() => inner.submitTurn(path))) {
					advance(step)
				}
			} else if (step.kind === "refused" && samePath(step.path, path)) {
				inner.submitTurn(path) // the engine's rejection is the lesson
				advance(step)
			} else if (legalTurns(latest.game).some((turn) => samePath(turn.path, path))) {
				snapshot(latest)
				publish({ step, hint: true })
			} else {
				inner.submitTurn(path)
			}
		},
		claimDam: (points) => {
			const step = playerAt(index)
			// Out of step the engine refuses it, so forwarding is all there is to do.
			if (accepted(() => inner.claimDam(points)) && step?.kind === "dam") {
				advance(step)
			}
		},
		progress: (listener) => {
			watchers.add(listener)
			listener(progress)
			return () => void watchers.delete(listener)
		},
		rematch: () => undefined,
		leave: () => undefined,
		resign: () => undefined,
		offerDraw: () => undefined,
		answerDraw: () => undefined,
		present: () => undefined,
	}
}
