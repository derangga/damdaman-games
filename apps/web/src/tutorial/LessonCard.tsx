import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { LevelButtons } from "../app/LevelButtons"
import { SunButton } from "../app/SunButton"
import type { Level } from "../match/bot"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import type { Lesson, PlayerStep, Progress } from "./lesson"

const hintOf = (step: PlayerStep | null) =>
	step?.kind === "dam" ? m.tutorial_hint_dam() : m.tutorial_hint()

const Body = (props: { title: string; text: string; hint: string | null }) => (
	<>
		<h2>{props.title}</h2>
		<p class="lesson-text">{props.text}</p>
		<Show when={props.hint}>{(hint) => <p class="lesson-hint">{hint()}</p>}</Show>
	</>
)

// A polite live region: a screen reader hears the next step without losing the board.
// Every body sits hidden in one grid cell, so the card keeps one height and the board never resizes.
export const LessonCard = (props: {
	lessons: ReadonlyArray<Lesson>
	index: number
	progress: Progress
	canSkip: boolean
	onSkip: () => void
}) => {
	const total = () => props.lessons.length
	const finished = () => props.progress.step === null
	const last = () => props.index === total() - 1
	const sizers = createMemo(() =>
		props.lessons.flatMap((each, i) => [
			...each.steps.flatMap((step) =>
				step.kind === "reply" || step.kind === "replyDam"
					? []
					: [{ title: each.title(), text: step.text(), hint: hintOf(step) }],
			),
			{
				title: i === total() - 1 ? m.tutorial_ready() : each.title(),
				text: each.done(),
				hint: null,
			},
		]),
	)
	return (
		<Show when={props.lessons[props.index]}>
			{(lesson) => (
				<section class="lesson-card" aria-live="polite">
					<div class="lesson-top">
						<p class="lesson-count">{m.tutorial_lesson({ n: props.index + 1, total: total() })}</p>
						<Show when={props.canSkip && !(finished() && last())}>
							<button type="button" class="ghost-btn lesson-skip" onClick={() => props.onSkip()}>
								{m.tutorial_skip()}
							</button>
						</Show>
					</div>
					<div class="lesson-body">
						<div>
							<Body
								title={finished() && last() ? m.tutorial_ready() : lesson().title()}
								text={props.progress.step ? props.progress.step.text() : lesson().done()}
								hint={props.progress.hint ? hintOf(props.progress.step) : null}
							/>
						</div>
						<For each={sizers()}>
							{(sizer) => (
								<div class="lesson-sizer" aria-hidden="true">
									<Body {...sizer} />
								</div>
							)}
						</For>
					</div>
				</section>
			)}
		</Show>
	)
}

/** Same slot and height as the match buttons: the board keeps its size and the thumb stays put. */
export const LessonDone = (props: {
	index: number
	total: number
	onNext: () => void
	onQuickMatch: () => void
	onComputer: (level: Level) => void
	onLobby: () => void
}) => {
	const [choosing, setChoosing] = createSignal(false)
	return (
		<div class="actions">
			<p class="status" role="status" data-tone="quiet">
				<span class="status-dot" aria-hidden="true" />
				{choosing()
					? m.computer_choose_level()
					: m.tutorial_lesson_done({ n: props.index + 1, total: props.total })}
			</p>
			<div class="buttons lesson-done-buttons">
				<Switch
					fallback={
						<>
							<Button.Slate onClick={() => props.onLobby()}>{m.result_back()}</Button.Slate>
							<Button.Slate onClick={() => setChoosing(true)}>
								{m.lobby_play_computer()}
							</Button.Slate>
							<SunButton onClick={() => props.onQuickMatch()}>{m.tutorial_quick_match()}</SunButton>
						</>
					}
				>
					<Match when={props.index < props.total - 1}>
						<SunButton onClick={() => props.onNext()}>{m.tutorial_next()}</SunButton>
					</Match>
					<Match when={choosing()}>
						<LevelButtons onPick={(level) => props.onComputer(level)} />
					</Match>
				</Switch>
			</div>
		</div>
	)
}
