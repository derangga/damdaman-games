import { legalTurns } from "@damdaman/engine"
import type { PointId } from "@damdaman/engine"
import { defaultSetup, localSource } from "../match/local-source"
import { MatchEvent } from "../match/types"
import type { MatchView } from "../match/types"
import type { Lesson, PlayerStep, Progress, ReplyStep, Step, TutorialSource } from "./lesson"
import { startState } from "./lessons"

const REPLY_MS = 600

const isReply = (step: Step): step is ReplyStep => step.kind === "reply" || step.kind === "replyDam"

const samePath = (a: ReadonlyArray<PointId>, b: ReadonlyArray<PointId>) =>
	a.length === b.length && a.every((id, i) => id === b[i])

export const tutorialSource = (lesson: Lesson): TutorialSource => {
	const inner = localSource(defaultSetup, lesson.turn, startState(lesson))
	const outs = new Set<(event: MatchEvent) => void>()
	const watchers = new Set<(progress: Progress) => void>()
	let latest: MatchView | null = null
	let timer: ReturnType<typeof setTimeout> | null = null
	let index = 0
	let done = false

	// Forcing `you` keeps B's stones B's during the reply gap. `ended` offers no moves once the lesson is done.
	const asPlayer = (event: MatchEvent): MatchEvent =>
		"view" in event
			? { ...event, view: { ...event.view, you: "A", status: done ? "ended" : event.view.status } }
			: event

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

	// Only a move the engine takes bumps `seq`.
	const accepted = (play: () => void) => {
		const before = latest?.seq
		play()
		return latest?.seq !== before
	}

	// Resending the same view puts the stone back without a rule error.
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
				return snapshot(latest)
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
