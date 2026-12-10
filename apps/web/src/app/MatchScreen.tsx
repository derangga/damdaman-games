import type { PointId, Seat } from "@damdaman/engine"
import { RoomId } from "@damdaman/protocol"
import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-solid"
import { Option, Schema } from "effect"
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Match,
	onSettled,
	Show,
	Switch,
	useContext,
} from "solid-js"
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

/** The word on a player's card: whose turn it is while no clock shows, or the result once the game is decided. */
const seatLabel = (result: MatchResult | Over | null, seat: Seat, toMove: boolean) => {
	if (result === null) {
		return toMove ? m.match_seat_to_move() : m.match_seat_waiting()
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

export const Skeleton = (props: { notice: string | null }) => (
	<div class="match" aria-busy="true" aria-label={m.match_loading()}>
		<Show when={props.notice}>
			{(notice) => (
				<p role="status" style={{ "grid-area": "head" }}>
					{notice()} <LeaveLink />
				</p>
			)}
		</Show>
		<div class="card-slot" data-slot="top">
			<div class="skeleton card-skeleton" />
		</div>
		<div class="board">
			<div class="board-skeleton" />
		</div>
		<div class="card-slot" data-slot="bottom">
			<div class="skeleton card-skeleton" />
		</div>
		<div class="match-actions">
			<div class="skeleton actions-skeleton" />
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
	const [room, setRoom] = createSignal(roomOfUrl())
	const computer = computerOfUrl()
	const level = levelOfUrl()
	const setLastRoom = useAtomSet(() => lastRoomAtom)
	/** A rematch moved the match to a new room: the URL follows, and Back still goes to where the player came from. */
	const onMoved = (roomId: RoomId) => {
		writeEntry(`/match?room=${roomId}`, true)
		setLastRoom(roomId)
		setRoom(roomId)
	}
	const roomId = createMemo((): RoomId | null => {
		const current = room()
		return current === "bad" ? null : current
	})
	return (
		<Show
			when={room() === "bad"}
			fallback={<LiveMatch room={roomId()} computer={computer} level={level} onMoved={onMoved} />}
		>
			<main>
				<p role="alert">{m.match_bad_link()}</p>
				<LeaveLink />
			</main>
		</Show>
	)
}

/** Shown when another tab of this browser plays the room. */
export const OtherTab = (props: { onTakeOver: () => void }) => (
	<main class="other-tab">
		<p role="status">{m.match_other_tab()}</p>
		<Button.Slate onClick={() => props.onTakeOver()}>{m.match_play_here()}</Button.Slate>
		<LeaveLink />
	</main>
)

const LiveMatch = (props: {
	room: RoomId | null
	computer: boolean
	/** The computer's level. Play again keeps it. */
	level: Level
	onMoved: (roomId: RoomId) => void
}) => {
	const registry = useContext(RegistryContext)
	const leave = useLeaveToLobby()
	const [round, setRound] = createSignal(0)
	const [actions, setActions] = createSignal<MatchActions | null>(null)
	const [marked, setPicks] = createSignal<ReadonlyArray<PointId> | null>(null)
	const view = useAtomValue(() => serverAtom)
	const settled = useAtomValue(() => settledAtom)
	const result = useAtomValue(() => settledResultAtom)
	const away = useAtomValue(() => awayAtom)
	const damLit = useAtomValue(() => damLitAtom)
	const connection = useAtomValue(() => connectionAtom)
	const rematch = useAtomValue(() => rematchAtom)
	const moved = useAtomValue(() => movedAtom)
	const moves = useAtomValue(() => movesAtom)
	const [panel, setPanel] = createSignal<Panel>(null)
	const pending = useAtomValue(
		() => localAtom,
		(local) => local.pending,
	)
	// The clocks follow the server view: the Room's clock runs while the board animates.
	const serverNow = useServerNow(() => view())
	const clocks = createMemo(() => matchClocks(view(), serverNow()))
	const reduced = useReducedMotion()
	// One tab plays a room. A tab that finds another one playing it connects only after "Play here".
	const { claim, takeOver } = useTabClaim(() => props.room)
	const bottom = () => (props.room ? (view()?.you ?? LOCAL_BOTTOM) : LOCAL_BOTTOM)
	// Online or against the computer, `you` is the player. On one screen both players share the clock and the alert.
	const solo = createMemo(() => props.computer && props.room === null)
	const player = createMemo(() => playerSeat(props.room, solo(), settled()))
	const mineToMove = createMemo(() => playerToMove(props.room, solo(), settled()))
	// The memos keep a new view from restarting what only follows these.
	const mine = createMemo(() => claim() === "mine")
	// DAM picking ends when the claim is no longer on offer.
	const picks = () => (damLit() ? marked() : null)
	useWakeLock(() => settled()?.status === "playing" && mine())

	createEffect(
		() => (mine() ? { room: props.room, solo: solo(), level: props.level, round: round() } : null),
		(key) => {
			if (key === null) {
				return
			}
			const source = sourceFor(key.room, key.solo, key.level)
			const connected = connectMatch(registry, source, {
				bottom: key.room ? undefined : LOCAL_BOTTOM,
			})
			setActions(connected)
			return () => {
				connected.dispose()
				setActions(null)
			}
		},
	)

	onSettled(() => watchMatchSounds(registry, { reduced, bottom }))

	createEffect(
		() => (props.room !== null && mineToMove() ? props.room : null),
		(turnIn) => {
			if (turnIn !== null) {
				playSound("turn")
			}
		},
	)

	// The jingle plays once as the match ends, and again after a local "Play again".
	const jingle = createMemo(() => {
		const done = result()
		return done && resultSound(done, player())
	})
	createEffect(jingle, (name) => {
		if (name) {
			playSound(name)
		}
	})

	// One tick for each of the warning seconds of the player to move.
	const turnClock = createMemo(() => {
		const current = view()
		return (current && clocks()?.[current.game.turn]) ?? { seconds: 0, warning: false }
	})
	const seconds = createMemo(() => turnClock().seconds)
	const warning = createMemo(() => turnClock().warning)
	createEffect(
		() => [warning(), seconds(), mineToMove(), pending()] as const,
		([warns, , myMove, sent]) => {
			// Once the turn is sent, the player can no longer move, so the clock stops nagging.
			if (warns && myMove && !sent) {
				playSound("tick")
			}
		},
	)

	createEffect(moved, (roomId) => {
		if (roomId !== null) {
			props.onMoved(roomId)
		}
	})

	const onTap = (point: PointId) => {
		const connected = actions()
		const current = view()
		if (!connected || !current) {
			return
		}
		const marks = picks()
		if (marks === null) {
			return connected.tap(point)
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
		connected.claim(next.picked)
	}

	const notice = () => connectionText(connection())
	const ready = () => {
		const server = view()
		const shown = settled()
		const connected = actions()
		return server && shown && connected
			? { view: server, settled: shown, actions: connected }
			: null
	}

	return (
		<Switch fallback={<Skeleton notice={notice()} />}>
			<Match when={claim() === "other"}>
				<OtherTab onTakeOver={takeOver} />
			</Match>
			<Match when={ready()}>
				{(r) => {
					// The three views, which are all there once the match shows.
					const v = () => r().view
					const s = () => r().settled
					const act = () => r().actions
					const top = () => (bottom() === "A" ? "B" : "A")
					const ended = () => result() !== null
					const online = () => props.room !== null
					const opponent = () => s().seats[top()].name
					// "Draw offers": `drawOffer` is the seat that offered. Draw and Resign exist only in a Room.
					const offered = () => online() && v().drawOffer === v().you
					const locked = () => online() && v().drawOffer !== null
					const incoming = () => online() && v().drawOffer !== null && v().drawOffer !== v().you
					const hint = () => (online() ? rulesHint(bottom(), opponent(), v().setup.rules) : null)
					// A still-there check waiting for an answer: the player to move gets the prompt, the other a note.
					const afk = () => {
						const current = v()
						return online() && !ended() && current.status === "playing" ? current.afkDeadline : null
					}
					const SeatCard = (card: { seat: Seat; slot: "top" | "bottom" }) => (
						<div class="card-slot" data-slot={card.slot}>
							<PlayerCard
								seat={card.seat}
								name={s().seats[card.seat].name}
								left={stonesLeft(s().game, card.seat)}
								captured={
									<CapturedStones seat={card.seat} count={capturedBy(s().game, card.seat)} />
								}
								clock={ended() ? null : (clocks()?.[card.seat] ?? null)}
								active={!ended() && s().game.turn === card.seat}
								label={seatLabel(
									result(),
									card.seat,
									s().status === "playing" && s().game.turn === card.seat,
								)}
								away={s().seats[card.seat].connected ? null : { deadline: away()[card.seat] }}
							/>
						</div>
					)
					// An online match gets the result screen, which holds the rematch. The local game keeps its banner.
					return (
						<Show
							when={props.room !== null ? result() : null}
							fallback={
								<div class="match" data-ended={ended() ? "true" : "false"}>
									<MatchHeader
										title={setupLabel(v().setup)}
										online={online()}
										sub={solo() ? m.match_sub_computer() : undefined}
										onMenu={() => setPanel("menu")}
									>
										<Show when={notice()}>{(text) => <p role="status">{text()}</p>}</Show>
									</MatchHeader>
									<SeatCard seat={top()} slot="top" />
									<Show when={hint()}>{(text) => <p class="rules-hint">{text()}</p>}</Show>
									<For each={[round()]}>
										{() => (
											<BoardView
												view={v()}
												orientation={bottom()}
												actions={act()}
												picks={picks()}
												onTap={onTap}
											/>
										)}
									</For>
									<SeatCard seat={bottom()} slot="bottom" />
									<div class="match-actions">
										<For each={incoming() && !ended() ? [v().seq] : []}>
											{() => (
												<DrawPrompt
													name={s().seats[v().drawOffer ?? top()].name}
													onAnswer={(accept) => act().answerDraw(accept)}
												/>
											)}
										</For>
										<For each={afk() === null ? [] : [afk()]}>
											{(deadline) => (
												<AfkCheck
													mine={v().you === v().game.turn}
													name={s().seats[v().game.turn].name}
													deadline={deadline ?? 0}
													now={serverNow()}
													onPresent={() => act().present()}
												/>
											)}
										</For>
										<Show when={offered() && !ended()}>
											<p class="draw-note" role="status">
												{m.match_draw_waiting({ opponent: opponent() })}
											</p>
										</Show>
										<Show
											when={result()}
											fallback={
												<ActionBar
													view={v()}
													actions={act()}
													picked={picks()?.length ?? null}
													onDam={() => setPicks([])}
													onCancelDam={() => setPicks(null)}
												/>
											}
										>
											{(outcome) => (
												<GameEndBanner
													outcome={outcome()}
													view={s()}
													you={solo() ? LOCAL_BOTTOM : undefined}
													onAgain={() => {
														setPicks(null)
														setRound((n) => n + 1)
													}}
												/>
											)}
										</Show>
										<MoveList
											moves={moves()}
											you={player() === null ? null : bottom()}
											names={{ A: s().seats.A.name, B: s().seats.B.name }}
										/>
										<Show when={online() && !ended()}>
											<div class="match-foot">
												<DrawControls
													offered={offered()}
													locked={locked()}
													onOffer={() => act().offerDraw()}
													onResign={() => setPanel("resign")}
												/>
											</div>
										</Show>
									</div>
									<MatchMenu
										panel={panel()}
										onPanel={setPanel}
										online={online()}
										offered={offered()}
										locked={locked()}
										hint={hint()}
										opponent={opponent()}
										actions={act()}
										onLeave={leave}
									/>
								</div>
							}
						>
							{(done) => (
								<Result
									view={s()}
									result={done()}
									rematch={rematch()}
									connection={connection()}
									onRematch={() => act().rematch()}
									onLeave={() => {
										act().leave()
										leave()
									}}
								/>
							)}
						</Show>
					)
				}}
			</Match>
		</Switch>
	)
}
