import type { PointId } from "@damdaman/engine"
import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-solid"
import { createEffect, createSignal, For, onSettled, Show, useContext } from "solid-js"
import { watchMatchSounds } from "../audio/match-sounds"
import { ActionBar } from "../match/ActionBar"
import { BoardView } from "../match/BoardView"
import { damCandidates, pickDam } from "../match/dam"
import { SoundToggle } from "../match/SoundToggle"
import { connectMatch, damLitAtom, localAtom, serverAtom } from "../match/store"
import type { MatchActions } from "../match/store"
import { m } from "../paraglide/messages.js"
import { settingAtom } from "../settings/settings"
import { GuideLayer } from "../tutorial/GuideLayer"
import { LessonCard, LessonDone } from "../tutorial/LessonCard"
import type { Progress, TutorialSource } from "../tutorial/lesson"
import { LESSONS } from "../tutorial/lessons"
import { tutorialSource } from "../tutorial/source"
import { useReducedMotion } from "../ui/useReducedMotion"
import { Link } from "./Link"
import { useOpenComputer } from "./room"
import { useLeaveToLobby, useNavigate } from "./router"
import "../match/match.css"
import "./match-screen.css"
import "../tutorial/tutorial.css"

const tutorialSetting = settingAtom("tutorial")

/** The top of the game: the way out, the title and the sound. Leaving changes nothing: the lobby still offers it. */
const TutorialHeader = () => {
	const leave = useLeaveToLobby()
	return (
		<header class="tutorial-head">
			<Link to="lobby" class="tutorial-leave" onGo={leave}>
				‹ {m.match_leave_link()}
			</Link>
			<h1 class="tutorial-title">{m.title_tutorial()}</h1>
			<span class="tutorial-sound">
				<SoundToggle />
			</span>
		</header>
	)
}

/** The tutorial: one lesson at a time on a real board, with no clock and no opponent but the script. */
export const TutorialScreen = () => {
	const [index, setIndex] = createSignal(0)
	// A new lesson is a new screen: the connection, the board and the picks start over.
	return (
		<For each={[index()]}>
			{(each) => <LessonScreen index={each} onNext={() => setIndex((n) => n + 1)} />}
		</For>
	)
}

const LessonScreen = (props: { index: number; onNext: () => void }) => {
	const registry = useContext(RegistryContext)
	const leave = useLeaveToLobby()
	const navigate = useNavigate()
	const openComputer = useOpenComputer()
	const setTutorial = useAtomSet(() => tutorialSetting)
	// Skip is for the first run: a player who finished or skipped it before just leaves.
	const firstRun = useAtomValue(
		() => tutorialSetting,
		(setting) => setting === "unseen",
	)
	// The connection and the lesson's latest progress. The source reports at once, so they arrive together.
	const [live, setLive] = createSignal<{
		actions: MatchActions
		source: TutorialSource
		progress: Progress
	} | null>(null)
	const [marked, setPicks] = createSignal<ReadonlyArray<PointId> | null>(null)
	const view = useAtomValue(() => serverAtom)
	const damLit = useAtomValue(() => damLitAtom)
	const path = useAtomValue(
		() => localAtom,
		(local) => local.path,
	)
	const reduced = useReducedMotion()
	const lesson = () => LESSONS[props.index]
	// DAM picking ends when the claim is no longer on offer.
	const picks = () => (damLit() ? marked() : null)

	createEffect(
		() => ({ lesson: lesson(), last: props.index === LESSONS.length - 1 }),
		({ lesson: current, last }) => {
			if (!current) {
				return
			}
			const source = tutorialSource(current)
			const actions = connectMatch(registry, source, { bottom: "A" })
			const stop = source.progress((next) => {
				setLive({ actions, source, progress: next })
				// The last lesson played to its end is the tutorial done.
				if (last && next.step === null) {
					setTutorial("done")
				}
			})
			return () => {
				stop()
				actions.dispose()
			}
		},
	)

	onSettled(() => watchMatchSounds(registry, { reduced, bottom: () => "A" }))

	const step = () => live()?.progress.step ?? null
	const ready = () => {
		const connected = live()
		const current = view()
		return connected && current ? { live: connected, view: current } : null
	}
	const onTap = (point: PointId) => {
		const connected = live()
		const current = view()
		if (!connected || !current) {
			return
		}
		const { actions, source } = connected
		const refused = step()
		const steps = path()
		// The store grows a path only to legal points, so the step the engine must refuse goes to the source itself.
		if (
			refused?.kind === "refused" &&
			steps.length === 1 &&
			steps[0] === refused.path[0] &&
			point === refused.path[1]
		) {
			return source.submitTurn(refused.path)
		}
		const marks = picks()
		if (marks === null) {
			return actions.tap(point)
		}
		const next = pickDam(
			marks,
			point,
			damCandidates(current.game),
			current.game.pendingDam?.count ?? 3,
		)
		if (!next.done) {
			return setPicks(next.picked)
		}
		setPicks(null)
		actions.claim(next.picked)
	}

	return (
		<Show when={lesson()}>
			<Show
				when={ready()}
				fallback={
					<div class="tutorial" aria-busy="true">
						<TutorialHeader />
						<div class="board">
							<div class="board-skeleton" />
						</div>
					</div>
				}
			>
				{(r) => (
					<div class="tutorial">
						<TutorialHeader />
						<LessonCard
							lessons={LESSONS}
							index={props.index}
							progress={r().live.progress}
							canSkip={firstRun()}
							onSkip={() => {
								setTutorial("skipped")
								leave()
							}}
						/>
						<BoardView
							view={r().view}
							orientation="A"
							actions={r().live.actions}
							picks={picks()}
							onTap={onTap}
							overlay={
								<GuideLayer
									guide={r().view.game.turn === "A" ? step()?.guide : undefined}
									mode={r().view.setup.rules.mode}
								/>
							}
						/>
						{/* Always one bar in this slot, the match's or the lesson's end, so the board never changes size. */}
						<div class="tutorial-actions">
							<Show
								when={step()}
								fallback={
									<LessonDone
										index={props.index}
										total={LESSONS.length}
										onNext={() => props.onNext()}
										onQuickMatch={() => navigate("setup", { replace: true })}
										onComputer={(level) => openComputer(level, { replace: true })}
										onLobby={leave}
									/>
								}
							>
								<ActionBar
									view={r().view}
									actions={r().live.actions}
									picked={picks()?.length ?? null}
									onDam={() => setPicks([])}
									onCancelDam={() => setPicks(null)}
								/>
							</Show>
						</div>
					</div>
				)}
			</Show>
		</Show>
	)
}
