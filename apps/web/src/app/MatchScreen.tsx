import type { PointId, Seat } from "@damdaman/engine"
import { RegistryContext, useAtomValue } from "@effect/atom-react"
import { useCallback, useContext, useEffect, useState } from "react"
import { ActionBar } from "../match/ActionBar"
import { BoardView } from "../match/BoardView"
import { capturedBy, stonesLeft } from "../match/captured"
import { CapturedStones } from "../match/CapturedStones"
import { useMatchClock } from "../match/clock"
import { damCandidates, pickDam } from "../match/dam"
import { GameEndBanner } from "../match/GameEndBanner"
import { defaultSetup, localSource } from "../match/local-source"
import {
	connectMatch,
	damLitAtom,
	localAtom,
	serverAtom,
	settledAtom,
	settledOutcomeAtom,
} from "../match/store"
import type { MatchActions } from "../match/store"
import { PlayerCard } from "../ui/PlayerCard"
import { Link } from "./Link"
import "../match/match.css"
import "./match-screen.css"

/** Seat A sits at the bottom for the whole local match. */
const BOTTOM: Seat = "A"
const TOP: Seat = "B"

const Skeleton = () => (
	<div className="match" aria-busy="true" aria-label="Loading the match">
		<div className="card-slot" data-slot="top">
			<div className="skeleton card-skeleton" />
		</div>
		<div className="board">
			<div className="board-skeleton" />
		</div>
		<div className="card-slot" data-slot="bottom">
			<div className="skeleton card-skeleton" />
		</div>
		<div className="match-actions">
			<div className="skeleton actions-skeleton" />
		</div>
	</div>
)

/**
 * Two players on one device: the Phase 1 match screen. Owns the match's lifetime.
 * The board and the buttons follow the server view. The cards, the clock and the result follow the settled view,
 * which waits for the animation queue to empty, so the last hop is seen before the banner.
 */
export const MatchScreen = () => {
	const registry = useContext(RegistryContext)
	const [round, setRound] = useState(0)
	const [actions, setActions] = useState<MatchActions | null>(null)
	const [marked, setPicks] = useState<ReadonlyArray<PointId> | null>(null)
	const view = useAtomValue(serverAtom)
	const settled = useAtomValue(settledAtom)
	const outcome = useAtomValue(settledOutcomeAtom)
	const damLit = useAtomValue(damLitAtom)
	const animating = useAtomValue(localAtom).queue.length > 0
	const clock = useMatchClock(settled, animating)
	// DAM picking ends when the claim is no longer on offer.
	const picks = damLit ? marked : null

	useEffect(() => {
		const connected = connectMatch(registry, localSource(defaultSetup, "A"))
		// oxlint-disable-next-line react/set-state-in-effect -- the connection is the external system
		setActions(connected)
		return () => {
			connected.dispose()
			setActions(null)
		}
	}, [registry, round])

	const onTap = useCallback(
		(point: PointId) => {
			if (!actions || !view) return
			if (picks === null) return actions.tap(point)
			const next = pickDam(picks, point, damCandidates(view.game), view.game.pendingDam?.count ?? 3)
			if (!next.done) return setPicks(next.picked)
			setPicks(null)
			actions.claim(next.picked)
		},
		[actions, view, picks],
	)

	if (!view || !settled || !actions) return <Skeleton />
	const { game, seats } = settled
	const ended = outcome !== null && outcome.kind !== "ongoing"
	const card = (seat: Seat, slot: "top" | "bottom") => (
		<div className="card-slot" data-slot={slot}>
			<PlayerCard
				seat={seat}
				name={seats[seat].name}
				left={stonesLeft(game, seat)}
				captured={<CapturedStones seat={seat} count={capturedBy(game, seat)} />}
				clock={!ended && game.turn === seat ? clock : null}
				label={
					outcome?.kind === "win"
						? outcome.winner === seat
							? "Winner"
							: null
						: outcome?.kind === "draw"
							? "Draw"
							: "Waiting"
				}
			/>
		</div>
	)

	return (
		<div className="match" data-ended={ended}>
			<header className="match-head">
				<Link to="landing">‹ Leave</Link>
				<div>
					<h1>Klasik · {view.setup.rules.mode} stones</h1>
					<p>Two players, one screen · 30 s a turn</p>
				</div>
			</header>
			{card(TOP, "top")}
			<BoardView key={round} view={view} actions={actions} picks={picks} onTap={onTap} />
			{card(BOTTOM, "bottom")}
			<div className="match-actions">
				{ended ? (
					<GameEndBanner
						outcome={outcome}
						view={settled}
						onAgain={() => {
							setPicks(null)
							setRound((n) => n + 1)
						}}
					/>
				) : (
					<ActionBar
						view={view}
						actions={actions}
						picked={picks?.length ?? null}
						onDam={() => setPicks([])}
						onCancelDam={() => setPicks(null)}
					/>
				)}
			</div>
		</div>
	)
}
