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
import { useMe } from "../auth/use-me"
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
import { COMPUTER_FIRST_MOVE_MS } from "../match/opening"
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
import { countsAsFinish, recordFinish } from "../rating/prompt"
import { useTabClaim } from "../pwa/use-tab-claim"
import { useWakeLock } from "../pwa/wake-lock"
import { NewTitles } from "../titles/NewTitles"
import { useNewTitles } from "../titles/new-titles"
import { Button } from "../ui/Button"
import { PlayerCard } from "../ui/PlayerCard"
import { useReducedMotion } from "../ui/useReducedMotion"
import { Link } from "./Link"
import { setupLabel } from "./lobby-messages"
import { CouldNotConnect, FriendNoShow, PlayerNoShow, WaitingToStart } from "./MatchStart"
import { MatchHeader } from "./MatchHeader"
import { MatchMenu } from "./MatchMenu"
import type { Panel } from "./MatchMenu"
import { Opening } from "./Opening"
import type { Side } from "./Opening"
import { Result, resultSound } from "./Result"
import { lastRoomAtom, sceneAtom } from "./room"
import { useLeaveToLobby, writeEntry } from "./router"
import { useMatchStart } from "./use-match-start"
import { useOpening } from "./use-opening"
import "../match/match.css"
import "./match-screen.css"
import "./other-tab.css"

const LOCAL_BOTTOM: Seat = "A"

const roomOfUrl = (): RoomId | "bad" | null => {
	const room = new URLSearchParams(window.location.search).get("room")
	if (room === null) {
		return null
	}
	return Option.getOrElse(Schema.decodeUnknownOption(RoomId)(room), () => "bad" as const)
}

export const computerOfUrl = () =>
	new URLSearchParams(window.location.search).get("vs") === "computer"

/** Unknown means easy, so links from before the levels still work. */
export const levelOfUrl = (): Level => {
	const level = new URLSearchParams(window.location.search).get("level")
	return levels.find((each) => each === level) ?? "easy"
}

const sourceFor = (
	room: RoomId | null,
	computer: boolean,
	level: Level,
	firstDelayMs: number | undefined,
) => {
	if (room) {
		return roomSource(room)
	}
	return computer
		? botSource(defaultSetup, LOCAL_BOTTOM, { level, firstDelayMs })
		: localSource(defaultSetup, LOCAL_BOTTOM)
}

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

const computerName = (level: Level) => {
	switch (level) {
		case "easy":
			return m.opening_computer_easy()
		case "medium":
			return m.opening_computer_medium()
		case "hard":
			return m.opening_computer_hard()
	}
}

const seatLabel = (result: MatchResult | Over | null, seat: Seat, toMove: boolean) => {
	if (result === null) {
		return toMove ? m.match_seat_to_move() : m.match_seat_waiting()
	}
	if (result.kind === "win") {
		return result.winner === seat ? m.match_seat_winner() : null
	}
	return result.kind === "draw" ? m.outcome_draw() : null
}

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

/** The cards, clock and result follow the settled view, so the last hop is seen before the banner. */
export const MatchScreen = () => {
	const [room, setRoom] = createSignal(roomOfUrl())
	const computer = computerOfUrl()
	const level = levelOfUrl()
	const setLastRoom = useAtomSet(() => lastRoomAtom)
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
	const settledResult = useAtomValue(() => settledResultAtom)
	// Until this match connects, the store still holds the result of the one before it.
	const result = createMemo(() => (actions() === null ? null : settledResult()))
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
	const { claim, takeOver } = useTabClaim(() => props.room)
	const bottom = () => (props.room ? (view()?.you ?? LOCAL_BOTTOM) : LOCAL_BOTTOM)
	const solo = createMemo(() => props.computer && props.room === null)
	const player = createMemo(() => playerSeat(props.room, solo(), settled()))
	const mineToMove = createMemo(() => playerToMove(props.room, solo(), settled()))
	const mine = createMemo(() => claim() === "mine")
	const picks = () => (damLit() ? marked() : null)
	useWakeLock(() => settled()?.status === "playing" && mine())

	createEffect(
		() => (mine() ? { room: props.room, solo: solo(), level: props.level, round: round() } : null),
		(key) => {
			if (key === null) {
				return
			}
			const opensWithScene = registry.get(sceneAtom)?.kind === "computer"
			const source = sourceFor(
				key.room,
				key.solo,
				key.level,
				opensWithScene ? COMPUTER_FIRST_MOVE_MS : undefined,
			)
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

	const jingle = createMemo(() => {
		const done = result()
		return done && resultSound(done, player())
	})
	createEffect(jingle, (name) => {
		if (name) {
			playSound(name)
		}
	})

	const { me } = useMe()
	const finish = createMemo(() =>
		countsAsFinish(result(), props.room, solo()) ? `${props.room}:${round()}` : null,
	)
	createEffect(finish, (finished) => {
		const user = me()
		if (finished !== null && user !== null) {
			recordFinish(user.userId, props.room, Date.now())
		}
	})

	const beaten = createMemo(() => {
		const done = result()
		return solo() && done?.kind === "win" && done.winner === LOCAL_BOTTOM ? props.level : null
	})
	const newTitles = useNewTitles({ room: () => props.room, beaten, round })

	const turnClock = createMemo(() => {
		const current = view()
		return (current && clocks()?.[current.game.turn]) ?? { seconds: 0, warning: false }
	})
	const seconds = createMemo(() => turnClock().seconds)
	const warning = createMemo(() => turnClock().warning)
	createEffect(
		() => [warning(), seconds(), mineToMove(), pending()] as const,
		([warns, , myMove, sent]) => {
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

	const start = useMatchStart({ room: () => props.room, view, connection, serverNow, leave })

	// Until the first snapshot of this match, the store can still hold the one before it.
	const here = () => {
		const server = view()
		return server !== null && (props.room === null || server.roomId === props.room) ? server : null
	}
	const opening = useOpening({
		room: () => props.room,
		solo,
		phase: start.phase,
		status: () => here()?.status ?? null,
		elsewhere: () => claim() === "other",
	})
	// After the opening scene, never under it.
	createEffect(
		() => (props.room !== null && mineToMove() && !opening.covered() ? props.room : null),
		(turnIn) => {
			if (turnIn !== null) {
				playSound("turn")
			}
		},
	)
	const seat = () => here()?.you ?? "A"
	const them = () => (seat() === "A" ? "B" : "A")
	const youSide = (): Side => ({
		name: me()?.name ?? m.common_you(),
		seat: seat(),
		title: here() ? here()?.seats[seat()].title : (me()?.title ?? undefined),
	})
	const themSide = (): Side =>
		solo()
			? { name: computerName(props.level), seat: them(), computer: props.level }
			: { name: start.opponentName(), seat: them(), title: start.opponent()?.title }
	const openingInfo = () => {
		const server = here()
		return server === null
			? null
			: {
					first:
						server.game.turn === server.you
							? m.opening_you_first()
							: m.opening_they_first({ name: themSide().name }),
					setup: setupLabel(server.setup),
				}
	}
	// `Show` takes the scene away once it is done, and this only narrows the type.
	const sceneStage = () => {
		const now = opening.stage()
		return now === "done" ? "clash" : now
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

	const match = () => (
		<Switch fallback={<Skeleton notice={notice()} />}>
			<Match when={claim() === "other"}>
				<OtherTab onTakeOver={takeOver} />
			</Match>
			<Match when={start.leaving()}>{null}</Match>
			<Match when={start.waiting()}>
				{(current) => (
					// The scene says it while it shows: two live regions would both announce.
					<Show when={!opening.covered()}>
						<WaitingToStart
							you={me()?.name ?? m.common_you()}
							opponent={current().opponent}
							missing={current().missing}
							seconds={start.secondsLeft()}
						/>
					</Show>
				)}
			</Match>
			<Match when={start.phase() === "no-show-friend"}>
				<FriendNoShow
					name={start.opponentName()}
					canInvite={start.canInvite()}
					onInvite={start.inviteAgain}
					onLeave={leave}
				/>
			</Match>
			<Match when={start.phase() === "no-show"}>
				<PlayerNoShow name={start.opponentName()} onFind={start.findMatch} onLeave={leave} />
			</Match>
			<Match when={start.phase() === "cannot-connect"}>
				<CouldNotConnect onFind={start.findMatch} onLeave={leave} />
			</Match>
			<Match when={ready()}>
				{(r) => {
					const v = () => r().view
					const s = () => r().settled
					const act = () => r().actions
					const top = () => (bottom() === "A" ? "B" : "A")
					const ended = () => result() !== null
					const online = () => props.room !== null
					const opponent = () => s().seats[top()].name
					const offered = () => online() && v().drawOffer === v().you
					const locked = () => online() && v().drawOffer !== null
					const incoming = () => online() && v().drawOffer !== null && v().drawOffer !== v().you
					const hint = () => (online() ? rulesHint(bottom(), opponent(), v().setup.rules) : null)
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
												<>
													<Show when={newTitles().length > 0}>
														<NewTitles titles={newTitles()} />
													</Show>
													<GameEndBanner
														outcome={outcome()}
														view={s()}
														you={solo() ? LOCAL_BOTTOM : undefined}
														onAgain={() => {
															setPicks(null)
															setRound((n) => n + 1)
														}}
													/>
												</>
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
									titles={newTitles()}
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

	return (
		<>
			<div class="opening-under" inert={opening.covered()}>
				{match()}
			</div>
			<Show when={opening.covered()}>
				<Opening
					stage={sceneStage()}
					kind={opening.kind}
					you={youSide()}
					opponent={themSide()}
					info={openingInfo()}
					missing={start.phase() === "waiting-you" ? "you" : "them"}
					seconds={start.secondsLeft()}
				/>
			</Show>
		</>
	)
}
