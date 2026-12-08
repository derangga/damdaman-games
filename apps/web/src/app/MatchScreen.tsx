import type { PointId, Seat } from "@damdaman/engine"
import { RoomId } from "@damdaman/protocol"
import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react"
import { Option, Schema } from "effect"
import { useCallback, useContext, useEffect, useState } from "react"
import { playSound } from "../audio/engine"
import { watchMatchSounds } from "../audio/match-sounds"
import { ActionBar } from "../match/ActionBar"
import { BoardView } from "../match/BoardView"
import { capturedBy, stonesLeft } from "../match/captured"
import { CapturedStones } from "../match/CapturedStones"
import { AfkCheck } from "../match/AfkPrompt"
import { matchClocks, useServerNow } from "../match/clock"
import { damCandidates, pickDam } from "../match/dam"
import { DrawControls } from "../match/DrawControls"
import { DrawPrompt } from "../match/DrawPrompt"
import { GameEndBanner } from "../match/GameEndBanner"
import { rulesHint } from "../match/hint"
import { levels } from "../match/bot"
import type { Level } from "../match/bot"
import { botSource } from "../match/bot-source"
import { defaultSetup, localSource } from "../match/local-source"
import { MoveList } from "../match/MoveList"
import {
	awayAtom,
	connectMatch,
	connectionAtom,
	damLitAtom,
	localAtom,
	movedAtom,
	movesAtom,
	rematchAtom,
	serverAtom,
	settledAtom,
	settledResultAtom,
} from "../match/store"
import type { MatchActions, Over } from "../match/store"
import type { Connection, MatchResult, MatchView } from "../match/types"
import { roomSource } from "../net/room-socket"
import { m } from "../paraglide/messages.js"
import { useTabClaim } from "../pwa/use-tab-claim"
import { useWakeLock } from "../pwa/wake-lock"
import { Button } from "../ui/Button"
import { PlayerCard } from "../ui/PlayerCard"
import { useReducedMotion } from "../ui/useReducedMotion"
import { Link } from "./Link"
import { setupLabel } from "./lobby-messages"
import { MatchHeader } from "./MatchHeader"
import { MatchMenu } from "./MatchMenu"
import type { Panel } from "./MatchMenu"
import { Result, resultSound } from "./Result"
import { lastRoomAtom } from "./room"
import { useLeaveToLobby, writeEntry } from "./router"
import "../match/match.css"
import "./match-screen.css"
import "./other-tab.css"

/** Seat A sits at the bottom for the whole local match. Online, the player's own seat does. */
const LOCAL_BOTTOM: Seat = "A"

/** `/match?room=rm_...` is an online match. Without `room` it is the local game. A `room` that is no room id is `"bad"`. */
const roomOfUrl = (): RoomId | "bad" | null => {
	const room = new URLSearchParams(window.location.search).get("room")
	if (room === null) {
		return null
	}
	return Option.getOrElse(Schema.decodeUnknownOption(RoomId)(room), () => "bad" as const)
}

/** `/match?vs=computer` is a game against the computer, on this device. A `room` in the URL still wins. */
export const computerOfUrl = () =>
	new URLSearchParams(window.location.search).get("vs") === "computer"

/** The computer's level from `?level=`. A missing or unknown one is easy, so links from before the levels still work. */
export const levelOfUrl = (): Level => {
	const level = new URLSearchParams(window.location.search).get("level")
	return levels.find((each) => each === level) ?? "easy"
}

/** Where the match's views come from: the Room, the computer, or the other player on this device. */
const sourceFor = (room: RoomId | null, computer: boolean, level: Level) => {
	if (room) {
		return roomSource(room)
	}
	return computer
		? botSource(defaultSetup, LOCAL_BOTTOM, { level })
		: localSource(defaultSetup, LOCAL_BOTTOM)
}

/** The player's own seat, online or against the computer. Null on one screen, where both players share it. */
const playerSeat = (
	room: RoomId | null,
	computer: boolean,
	settled: MatchView | null,
): Seat | null => {
	if (room === null && !computer) {
		return null
	}
	return settled?.you ?? null
}

/** Whether the clock and the turn alert are the player's: always on one screen, else when the player is to move. */
const playerToMove = (room: RoomId | null, computer: boolean, settled: MatchView | null) => {
	if (settled?.status !== "playing") {
		return false
	}
	if (room === null && !computer) {
		return true
	}
	return settled.you === settled.game.turn
}

const connectionText = (connection: Connection) => {
	if (connection.kind === "live") {
		return null
	}
	if (connection.kind === "reconnecting") {
		return m.match_conn_reconnecting()
	}
	switch (connection.why) {
		case "replaced":
			return m.match_conn_replaced()
		case "no_seat":
			return m.match_conn_no_seat()
		case "rate_limited":
			return m.match_conn_rate_limited()
		case "lost":
			return m.match_conn_lost()
	}
}

/** The word on a player's card once the game is decided, or while it waits to start. */
const seatLabel = (result: MatchResult | Over | null, seat: Seat) => {
	if (result === null) {
		return m.match_seat_waiting()
	}
	if (result.kind === "win") {
		return result.winner === seat ? m.match_seat_winner() : null
	}
	return result.kind === "draw" ? m.outcome_draw() : null
}

/** Leaves the match: a link back to the lobby. The arrow is a mark, not a word. */
const LeaveLink = () => {
	const leave = useLeaveToLobby()
	return (
		<Link to="lobby" onGo={leave}>
			‹ {m.match_leave_link()}
		</Link>
	)
}

export const Skeleton = ({ notice }: { notice: string | null }) => (
	<div className="match" aria-busy="true" aria-label={m.match_loading()}>
		{notice && (
			<p role="status" style={{ gridArea: "head" }}>
				{notice} <LeaveLink />
			</p>
		)}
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
 * The match screen: two players on one device, one player against the computer (`?vs=computer`), or a match in a
 * Room (`?room=`). Owns the match's lifetime.
 * The board and the buttons follow the server view. The cards, the clock and the result follow the settled view,
 * which waits for the animation queue to empty, so the last hop is seen before the banner.
 */
export const MatchScreen = () => {
	const [room, setRoom] = useState(roomOfUrl)
	const [computer] = useState(computerOfUrl)
	const [level] = useState(levelOfUrl)
	const setLastRoom = useAtomSet(lastRoomAtom)
	/** A rematch moved the match to a new room: the URL follows, and Back still goes to where the player came from. */
	const onMoved = useCallback(
		(roomId: RoomId) => {
			writeEntry(`/match?room=${roomId}`, true)
			setLastRoom(roomId)
			setRoom(roomId)
		},
		[setLastRoom],
	)
	return room === "bad" ? (
		<main>
			<p role="alert">{m.match_bad_link()}</p>
			<LeaveLink />
		</main>
	) : (
		<Match room={room} computer={computer} level={level} onMoved={onMoved} />
	)
}

/** Shown when another tab of this browser plays the room. */
export const OtherTab = ({ onTakeOver }: { onTakeOver: () => void }) => (
	<main className="other-tab">
		<p role="status">{m.match_other_tab()}</p>
		<Button.Slate onClick={onTakeOver}>{m.match_play_here()}</Button.Slate>
		<LeaveLink />
	</main>
)

const Match = ({
	room,
	computer,
	level,
	onMoved,
}: {
	room: RoomId | null
	computer: boolean
	/** The computer's level. Play again keeps it. */
	level: Level
	onMoved: (roomId: RoomId) => void
}) => {
	const registry = useContext(RegistryContext)
	const leave = useLeaveToLobby()
	const [round, setRound] = useState(0)
	const [actions, setActions] = useState<MatchActions | null>(null)
	const [marked, setPicks] = useState<ReadonlyArray<PointId> | null>(null)
	const view = useAtomValue(serverAtom)
	const settled = useAtomValue(settledAtom)
	const result = useAtomValue(settledResultAtom)
	const away = useAtomValue(awayAtom)
	const damLit = useAtomValue(damLitAtom)
	const connection = useAtomValue(connectionAtom)
	const rematch = useAtomValue(rematchAtom)
	const moved = useAtomValue(movedAtom)
	const moves = useAtomValue(movesAtom)
	const [panel, setPanel] = useState<Panel>(null)
	const { pending } = useAtomValue(localAtom)
	// The clocks follow the server view: the Room's clock runs while the board animates.
	const serverNow = useServerNow(view)
	const clocks = matchClocks(view, serverNow)
	const reduced = useReducedMotion()
	// One tab plays a room. A tab that finds another one playing it connects only after "Play here".
	const { claim, takeOver } = useTabClaim(room)
	const bottom = room ? (view?.you ?? LOCAL_BOTTOM) : LOCAL_BOTTOM
	// Online or against the computer, `you` is the player. On one screen both players share the clock and the alert.
	const solo = computer && room === null
	const player = playerSeat(room, solo, settled)
	const mineToMove = playerToMove(room, solo, settled)
	// DAM picking ends when the claim is no longer on offer.
	const picks = damLit ? marked : null
	useWakeLock(settled?.status === "playing" && claim === "mine")

	useEffect(() => {
		if (claim !== "mine") {
			return
		}
		const source = sourceFor(room, solo, level)
		const connected = connectMatch(registry, source, { bottom: room ? undefined : LOCAL_BOTTOM })
		// oxlint-disable-next-line react/set-state-in-effect -- the connection is the external system
		setActions(connected)
		return () => {
			connected.dispose()
			setActions(null)
		}
	}, [registry, room, solo, level, round, claim])

	useEffect(
		() => watchMatchSounds(registry, { reduced: () => reduced, bottom: () => bottom }),
		[registry, reduced, bottom],
	)

	useEffect(() => {
		if (room && mineToMove) {
			playSound("turn")
		}
	}, [room, mineToMove])

	// The jingle plays once as the match ends, and again after a local "Play again".
	const jingle = result && resultSound(result, player)
	useEffect(() => {
		if (jingle) {
			playSound(jingle)
		}
	}, [jingle])

	// One tick for each of the warning seconds of the player to move.
	const { seconds, warning } = (view && clocks?.[view.game.turn]) ?? { seconds: 0, warning: false }
	useEffect(() => {
		// Once the turn is sent, the player can no longer move, so the clock stops nagging.
		if (warning && mineToMove && !pending) {
			playSound("tick")
		}
	}, [warning, seconds, mineToMove, pending])

	useEffect(() => {
		if (moved !== null) {
			onMoved(moved)
		}
	}, [moved, onMoved])

	const onTap = useCallback(
		(point: PointId) => {
			if (!actions || !view) {
				return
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
		[actions, view, picks],
	)

	if (claim === "other") {
		return <OtherTab onTakeOver={takeOver} />
	}
	const notice = connectionText(connection)
	if (!view || !settled || !actions) {
		return <Skeleton notice={notice} />
	}
	const { game, seats } = settled
	const top = bottom === "A" ? "B" : "A"
	const ended = result !== null
	const online = room !== null
	const opponent = seats[top].name
	// "Draw offers": `drawOffer` is the seat that offered. Draw and Resign exist only in a Room.
	const offered = online && view.drawOffer === view.you
	const locked = online && view.drawOffer !== null
	const incoming = online && view.drawOffer !== null && view.drawOffer !== view.you
	const hint = online ? rulesHint(bottom, opponent, view.setup.rules) : null
	// A still-there check waiting for an answer: the player to move gets the prompt, the other a note.
	const afk = online && !ended && view.status === "playing" ? view.afkDeadline : null
	// An online match gets the result screen, which holds the rematch. The local game keeps its banner.
	if (room && ended) {
		return (
			<Result
				view={settled}
				result={result}
				rematch={rematch}
				connection={connection}
				onRematch={actions.rematch}
				onLeave={() => {
					actions.leave()
					leave()
				}}
			/>
		)
	}
	const card = (seat: Seat, slot: "top" | "bottom") => (
		<div className="card-slot" data-slot={slot}>
			<PlayerCard
				seat={seat}
				name={seats[seat].name}
				left={stonesLeft(game, seat)}
				captured={<CapturedStones seat={seat} count={capturedBy(game, seat)} />}
				clock={ended ? null : (clocks?.[seat] ?? null)}
				active={!ended && game.turn === seat}
				label={seatLabel(result, seat)}
				away={seats[seat].connected ? null : { deadline: away[seat] }}
			/>
		</div>
	)

	return (
		<div className="match" data-ended={ended}>
			<MatchHeader
				title={setupLabel(view.setup)}
				online={online}
				sub={solo ? m.match_sub_computer() : undefined}
				onMenu={() => setPanel("menu")}
			>
				{notice && <p role="status">{notice}</p>}
			</MatchHeader>
			{card(top, "top")}
			{hint && <p className="rules-hint">{hint}</p>}
			<BoardView
				key={round}
				view={view}
				orientation={bottom}
				actions={actions}
				picks={picks}
				onTap={onTap}
			/>
			{card(bottom, "bottom")}
			<div className="match-actions">
				{incoming && !ended && (
					<DrawPrompt
						key={view.seq}
						name={seats[view.drawOffer ?? top].name}
						onAnswer={actions.answerDraw}
					/>
				)}
				{afk !== null && (
					<AfkCheck
						key={afk}
						mine={view.you === view.game.turn}
						name={seats[view.game.turn].name}
						deadline={afk}
						now={serverNow}
						onPresent={actions.present}
					/>
				)}
				{offered && !ended && (
					<p className="draw-note" role="status">
						{m.match_draw_waiting({ opponent })}
					</p>
				)}
				{ended ? (
					<GameEndBanner
						outcome={result}
						view={settled}
						you={solo ? LOCAL_BOTTOM : undefined}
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
				<MoveList
					moves={moves}
					you={player === null ? null : bottom}
					names={{ A: seats.A.name, B: seats.B.name }}
				/>
				{online && !ended && (
					<div className="match-foot">
						<DrawControls
							offered={offered}
							locked={locked}
							onOffer={actions.offerDraw}
							onResign={() => setPanel("resign")}
						/>
					</div>
				)}
			</div>
			<MatchMenu
				panel={panel}
				onPanel={setPanel}
				online={online}
				offered={offered}
				locked={locked}
				hint={hint}
				opponent={opponent}
				actions={actions}
				onLeave={leave}
			/>
		</div>
	)
}
