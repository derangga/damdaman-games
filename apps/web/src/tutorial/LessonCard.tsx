import { useState } from "react"
import { LevelButtons } from "../app/LevelButtons"
import { SunButton } from "../app/SunButton"
import type { Level } from "../match/bot"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import type { Lesson, PlayerStep, Progress } from "./lesson"

const hintOf = (step: PlayerStep | null) =>
	step?.kind === "dam" ? m.tutorial_hint_dam() : m.tutorial_hint()

/** One state of the card's body: the heading, what to do, and the hint when there is one. */
const Body = ({ title, text, hint }: { title: string; text: string; hint: string | null }) => (
	<>
		<h2>{title}</h2>
		<p className="lesson-text">{text}</p>
		{hint && <p className="lesson-hint">{hint}</p>}
	</>
)

/**
 * The card above the board: the lesson's number and title, then what to do, or what was learned once the lesson is
 * done. It is a polite live region, so a screen reader hears the next step without losing the board.
 *
 * The board takes the height the card leaves, so the card keeps one height for the whole tutorial: every body it can
 * show sits hidden in the same grid cell, and the tallest one sets the height, in any language and at any width.
 */
export const LessonCard = ({
	lessons,
	index,
	progress,
	canSkip,
	onSkip,
}: {
	lessons: ReadonlyArray<Lesson>
	index: number
	progress: Progress
	/** The tutorial is still unseen, so Skip can hide it for good. */
	canSkip: boolean
	onSkip: () => void
}) => {
	const lesson = lessons[index]
	if (!lesson) {
		return null
	}
	const total = lessons.length
	const finished = progress.step === null
	const last = index === total - 1
	const sizers = lessons.flatMap((each, i) => [
		...each.steps.flatMap((step) =>
			step.kind === "reply" || step.kind === "replyDam"
				? []
				: [{ title: each.title(), text: step.text(), hint: hintOf(step) }],
		),
		{ title: i === total - 1 ? m.tutorial_ready() : each.title(), text: each.done(), hint: null },
	])
	return (
		<section className="lesson-card" aria-live="polite">
			<div className="lesson-top">
				<p className="lesson-count">{m.tutorial_lesson({ n: index + 1, total })}</p>
				{canSkip && !(finished && last) && (
					<button type="button" className="ghost-btn lesson-skip" onClick={onSkip}>
						{m.tutorial_skip()}
					</button>
				)}
			</div>
			<div className="lesson-body">
				<div>
					<Body
						title={finished && last ? m.tutorial_ready() : lesson.title()}
						text={progress.step ? progress.step.text() : lesson.done()}
						hint={progress.hint ? hintOf(progress.step) : null}
					/>
				</div>
				{sizers.map((sizer, i) => (
					<div key={i} className="lesson-sizer" aria-hidden="true">
						<Body {...sizer} />
					</div>
				))}
			</div>
		</section>
	)
}

/**
 * Where the buttons are once a lesson is done: the same slot and height as the match buttons, so the board keeps its
 * size, and the next step is where the thumb already is. Play vs computer swaps the buttons for one per level.
 */
export const LessonDone = ({
	index,
	total,
	onNext,
	onQuickMatch,
	onComputer,
	onLobby,
}: {
	index: number
	total: number
	onNext: () => void
	onQuickMatch: () => void
	onComputer: (level: Level) => void
	onLobby: () => void
}) => {
	const [choosing, setChoosing] = useState(false)
	const buttons = () => {
		if (index < total - 1) {
			return <SunButton onClick={onNext}>{m.tutorial_next()}</SunButton>
		}
		if (choosing) {
			return <LevelButtons onPick={onComputer} />
		}
		return (
			<>
				<Button.Slate onClick={onLobby}>{m.result_back()}</Button.Slate>
				<Button.Slate onClick={() => setChoosing(true)}>{m.lobby_play_computer()}</Button.Slate>
				<SunButton onClick={onQuickMatch}>{m.tutorial_quick_match()}</SunButton>
			</>
		)
	}
	return (
		<div className="actions">
			<p className="status" role="status" data-tone="quiet">
				<span className="status-dot" aria-hidden="true" />
				{choosing ? m.computer_choose_level() : m.tutorial_lesson_done({ n: index + 1, total })}
			</p>
			<div className="buttons lesson-done-buttons">{buttons()}</div>
		</div>
	)
}
