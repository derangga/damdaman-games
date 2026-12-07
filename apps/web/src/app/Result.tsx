import type { Seat } from "@damdaman/engine"
import { useEffect, useState } from "react"
import type { SoundName } from "../audio/sounds"
import { capturedBy } from "../match/captured"
import { drawReasons, reasons } from "../match/GameEndBanner"
import { canLeave, rematchStatus } from "../match/rematch"
import type { RematchStatus } from "../match/rematch"
import type { Over, Rematch } from "../match/store"
import type { Connection, MatchResult, MatchView } from "../match/types"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import { TimerRing } from "../ui/TimerRing"
import { matchLine } from "./result-line"
import "./result.css"

/** The result shown by the headline: what the player reads first, then the reason in plain words. */
const headline = (result: MatchResult | Over, view: MatchView) => {
	const name = (seat: Seat) => view.seats[seat].name
	if (result.kind === "win") {
		const loser = result.winner === "A" ? "B" : "A"
		const reason = reasons[result.reason]({ name: name(loser) })
		return result.winner === view.you
			? { title: m.result_you_win(), cheer: m.result_cheer(), reason, won: true }
			: { title: m.result_wins({ name: name(result.winner) }), cheer: null, reason, won: false }
	}
	if (result.kind === "draw") {
		return {
			title: m.outcome_draw(),
			cheer: null,
			reason: drawReasons[result.reason](),
			won: false,
		}
	}
	return result.kind === "aborted"
		? {
				title: m.result_cancelled(),
				cheer: null,
				reason: m.result_never_joined(),
				won: false,
			}
		: { title: m.result_over(), cheer: null, reason: null, won: false }
}

/**
 * The jingle of the result. A match that never ran has none. `you` is null on one screen, where the winner is
 * whoever won.
 */
export const resultSound = (result: MatchResult | Over, you: Seat | null): SoundName | null => {
	if (result.kind === "win") {
		return you === null || result.winner === you ? "win" : "lose"
	}
	return result.kind === "draw" ? "draw" : null
}

/** Where each burst sits and what it is. How it flies out is `.burst-N` in result.css. */
const BURSTS = [
	{ at: [34, 58], kind: "stone" },
	{ at: [150, 52], kind: "spark" },
	{ at: [24, 128], kind: "spark" },
	{ at: [158, 122], kind: "stone" },
	{ at: [62, 22], kind: "spark" },
	{ at: [122, 18], kind: "dot" },
	{ at: [92, 156], kind: "dot" },
] as const
/** The player's stone, crowned, while stones and sparks burst out. The motion stops under reduced motion. */
const Celebration = () => (
	<svg width="180" height="170" viewBox="0 0 180 170" aria-hidden="true" className="celebration">
		{BURSTS.map((b, i) => {
			const [x, y] = b.at
			return (
				<g key={b.kind + String(i)} className={`burst burst-${i}`}>
					{b.kind === "stone" && (
						<>
							<circle cx={x} cy={y + 2.2} r="11" fill="#B9C6DC" />
							<circle cx={x} cy={y} r="9.7" fill="#fff" stroke="#1D3E8A" strokeWidth="2.6" />
							<circle cx={x} cy={y} r="2.6" fill="#1D3E8A" />
						</>
					)}
					{b.kind === "spark" && (
						<path
							d={`M${x} ${y - 10} L${x + 3} ${y - 3} L${x + 10} ${y} L${x + 3} ${y + 3} L${x} ${y + 10} L${x - 3} ${y + 3} L${x - 10} ${y} L${x - 3} ${y - 3}z`}
							fill="#FFD60A"
						/>
					)}
					{b.kind === "dot" && <circle cx={x} cy={y} r="6" fill="#FF5A36" />}
				</g>
			)
		})}
		<g className="king">
			<circle cx="90" cy="108" r="40" fill="#B9C6DC" />
			<circle cx="90" cy="100" r="35.2" fill="#fff" stroke="#1D3E8A" strokeWidth="9.6" />
			<circle cx="90" cy="100" r="9.6" fill="#1D3E8A" />
			<g className="crown">
				<path
					d="M62 62 L66 34 L78 50 L90 28 L102 50 L114 34 L118 62 Z"
					fill="#FFD60A"
					stroke="#B38F00"
					strokeWidth="3"
					strokeLinejoin="round"
				/>
				<rect
					x="60"
					y="60"
					width="60"
					height="10"
					rx="4"
					fill="#FFD60A"
					stroke="#B38F00"
					strokeWidth="3"
				/>
				<circle cx="90" cy="45" r="4" fill="#FF5A36" />
				<circle cx="72" cy="52" r="3" fill="#fff" />
				<circle cx="108" cy="52" r="3" fill="#fff" />
			</g>
		</g>
	</svg>
)

const StoneIcon = ({ seat }: { seat: Seat }) => (
	<svg width="22" height="22" viewBox="0 0 20 20" aria-hidden="true">
		{seat === "A" ? (
			<>
				<circle cx="10" cy="11.5" r="8" fill="#9E2414" />
				<circle cx="10" cy="10" r="8" fill="#E8432C" />
				<ellipse cx="8" cy="7" rx="3.5" ry="2" fill="#fff" opacity=".45" />
			</>
		) : (
			<>
				<circle cx="10" cy="11.5" r="8" fill="#B9C6DC" />
				<circle cx="10" cy="10" r="7" fill="#fff" stroke="#1D3E8A" strokeWidth="2.2" />
				<circle cx="10" cy="10" r="2" fill="#1D3E8A" />
			</>
		)}
	</svg>
)

/** One row of the table: a label and the two players' numbers, the player's own first. */
const Stat = ({ label, you, opponent }: { label: string; you: number; opponent: number }) => (
	<div className="result-row" role="row">
		<span role="rowheader">{label}</span>
		<span role="cell">{you}</span>
		<span role="cell">{opponent}</span>
	</div>
)

const ZONE_TEXT = {
	pending: m.result_zone_pending,
	starting: m.result_zone_starting,
	closed: m.result_zone_closed,
} as const

const zoneText = (status: RematchStatus, opponent: string) => {
	switch (status.kind) {
		case "open":
			return status.opponentReady ? m.result_zone_they_want({ opponent }) : m.result_zone_open()
		case "waiting":
			return m.result_zone_waiting({ opponent })
		default:
			return ZONE_TEXT[status.kind]()
	}
}

/** The rematch zone is live: a countdown from the Room's deadline. A new reading every 250 ms keeps the second honest. */
const useClockNow = () => {
	const [now, setNow] = useState(() => Date.now())
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 250)
		return () => clearInterval(timer)
	}, [])
	return now
}

/**
 * The result screen of an online match: the headline (a crowned stone when the player won), the numbers, and a
 * 15 s rematch countdown with Rematch and Back to lobby. Rematch is off unless the player may still press it and the
 * socket is live: after a press, once the window is over, and while the connection is down.
 */
export const Result = ({
	view,
	result,
	rematch,
	connection,
	onRematch,
	onLeave,
}: {
	view: MatchView
	result: MatchResult | Over
	rematch: Rematch
	connection: Connection
	onRematch: () => void
	onLeave: () => void
}) => {
	const status = rematchStatus(rematch, view.you, view.status, useClockNow())
	const you = view.you
	const opponent = you === "A" ? "B" : "A"
	const { title, cheer, reason, won } = headline(result, view)
	const canPress = status.kind === "open" && connection.kind === "live"
	return (
		<main className="result" data-won={won}>
			<header className="result-head">
				{won && <Celebration />}
				<h1>{title}</h1>
				{cheer && <p className="result-cheer">{cheer}</p>}
				{reason && <p className="result-reason">{reason}</p>}
			</header>
			<div className="result-body">
				<section className="result-card" role="table" aria-label={m.result_table_label()}>
					<div className="result-row result-names" role="row">
						<span aria-hidden="true" />
						<span role="columnheader">
							<StoneIcon seat={you} />
							{m.common_you()}
						</span>
						<span role="columnheader">
							<StoneIcon seat={opponent} />
							{view.seats[opponent].name}
						</span>
					</div>
					<Stat
						label={m.result_stat_captured()}
						you={capturedBy(view.game, you)}
						opponent={capturedBy(view.game, opponent)}
					/>
					<Stat
						label={m.result_stat_kings()}
						you={view.stats.kings[you]}
						opponent={view.stats.kings[opponent]}
					/>
					<Stat
						label={m.result_stat_dams()}
						you={view.stats.dams[you]}
						opponent={view.stats.dams[opponent]}
					/>
				</section>
				<p className="result-line">{matchLine(view)}</p>
				<div className="result-actions">
					<p className="result-zone" role="status">
						{(status.kind === "open" || status.kind === "waiting") && (
							<TimerRing {...status.ring} />
						)}
						{zoneText(status, view.seats[opponent].name)}
					</p>
					{/* Rematch comes first in the DOM, so a phone stacks it on top. A desktop row reverses it. */}
					<div className="result-buttons">
						<Button.Rematch disabled={!canPress} onClick={onRematch}>
							{m.result_rematch()}
						</Button.Rematch>
						{/* Once both seats are ready the Room ignores a leave, so a player who left would only be moved without the screen. */}
						<Button.Paper disabled={!canLeave(status)} onClick={onLeave}>
							{m.result_back()}
						</Button.Paper>
					</div>
				</div>
			</div>
		</main>
	)
}
