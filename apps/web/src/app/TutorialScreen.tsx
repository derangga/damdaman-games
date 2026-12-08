import type { PointId } from "@damdaman/engine"
import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react"
import { useCallback, useContext, useEffect, useState } from "react"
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
		<header className="tutorial-head">
			<Link to="lobby" className="tutorial-leave" onGo={leave}>
				‹ {m.match_leave_link()}
			</Link>
			<h1 className="tutorial-title">{m.title_tutorial()}</h1>
			<span className="tutorial-sound">
				<SoundToggle />
			</span>
		</header>
	)
}

/** The tutorial: one lesson at a time on a real board, with no clock and no opponent but the script. */
export const TutorialScreen = () => {
	const [index, setIndex] = useState(0)
	// A new lesson is a new screen: the connection, the board and the picks start over.
	return <LessonScreen key={index} index={index} onNext={() => setIndex((n) => n + 1)} />
}

const LessonScreen = ({ index, onNext }: { index: number; onNext: () => void }) => {
	const registry = useContext(RegistryContext)
	const leave = useLeaveToLobby()
	const navigate = useNavigate()
	const openComputer = useOpenComputer()
	const setTutorial = useAtomSet(tutorialSetting)
	// Skip is for the first run: a player who finished or skipped it before just leaves.
	const firstRun = useAtomValue(tutorialSetting) === "unseen"
	// The connection and the lesson's latest progress. The source reports at once, so they arrive together.
	const [live, setLive] = useState<{
		actions: MatchActions
		source: TutorialSource
		progress: Progress
	} | null>(null)
	const [marked, setPicks] = useState<ReadonlyArray<PointId> | null>(null)
	const view = useAtomValue(serverAtom)
	const damLit = useAtomValue(damLitAtom)
	const { path } = useAtomValue(localAtom)
	const reduced = useReducedMotion()
	const lesson = LESSONS[index]
	const last = index === LESSONS.length - 1
	// DAM picking ends when the claim is no longer on offer.
	const picks = damLit ? marked : null

	useEffect(() => {
		if (!lesson) {
			return
		}
		const source = tutorialSource(lesson)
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
	}, [registry, lesson, last, setTutorial])

	useEffect(
		() => watchMatchSounds(registry, { reduced: () => reduced, bottom: () => "A" }),
		[registry, reduced],
	)

	const step = live?.progress.step ?? null
	const onTap = useCallback(
		(point: PointId) => {
			if (!live || !view) {
				return
			}
			const { actions, source } = live
			// The store grows a path only to legal points, so the step the engine must refuse goes to the source itself.
			if (
				step?.kind === "refused" &&
				path.length === 1 &&
				path[0] === step.path[0] &&
				point === step.path[1]
			) {
				return source.submitTurn(step.path)
			}
			if (picks === null) {
				return actions.tap(point)
			}
			const next = pickDam(picks, point, damCandidates(view.game), view.game.pendingDam?.count ?? 3)
			if (!next.done) {
				return setPicks(next.picked)
			}
			setPicks(null)
			actions.claim(next.picked)
		},
		[live, view, step, path, picks],
	)

	if (!lesson) {
		return null
	}
	if (!live || !view) {
		return (
			<div className="tutorial" aria-busy="true">
				<TutorialHeader />
				<div className="board">
					<div className="board-skeleton" />
				</div>
			</div>
		)
	}
	return (
		<div className="tutorial">
			<TutorialHeader />
			<LessonCard
				lessons={LESSONS}
				index={index}
				progress={live.progress}
				canSkip={firstRun}
				onSkip={() => {
					setTutorial("skipped")
					leave()
				}}
			/>
			<BoardView
				view={view}
				orientation="A"
				actions={live.actions}
				picks={picks}
				onTap={onTap}
				overlay={
					<GuideLayer
						guide={view.game.turn === "A" ? step?.guide : undefined}
						mode={view.setup.rules.mode}
					/>
				}
			/>
			{/* Always one bar in this slot, the match's or the lesson's end, so the board never changes size. */}
			<div className="tutorial-actions">
				{step ? (
					<ActionBar
						view={view}
						actions={live.actions}
						picked={picks?.length ?? null}
						onDam={() => setPicks([])}
						onCancelDam={() => setPicks(null)}
					/>
				) : (
					<LessonDone
						index={index}
						total={LESSONS.length}
						onNext={onNext}
						onQuickMatch={() => navigate("setup", { replace: true })}
						onComputer={(level) => openComputer(level, { replace: true })}
						onLobby={leave}
					/>
				)}
			</div>
		</div>
	)
}
