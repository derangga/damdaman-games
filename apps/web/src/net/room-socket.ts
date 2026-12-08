import { applyTurn, claimDam, outcome } from "@damdaman/engine"
import type { PointId } from "@damdaman/engine"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { RoomId } from "@damdaman/protocol"
import { Exit, Predicate, Schema } from "effect"
import { bumpStats } from "../match/stats"
import { MatchEvent } from "../match/types"
import type { Connection, MatchSource, MatchView } from "../match/types"

/** What the socket needs from the browser. Tests swap in fakes. */
export type RoomSocketDeps = {
	origin: string
	WebSocket: typeof WebSocket
	setTimeout: (run: () => void, ms: number) => number
	clearTimeout: (handle: number) => void
	now: () => number
	document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">
}

export const browserDeps = (): RoomSocketDeps => ({
	origin: location.origin,
	WebSocket,
	setTimeout: (run, ms) => window.setTimeout(run, ms),
	clearTimeout: (handle) => window.clearTimeout(handle),
	now: () => Date.now(),
	document,
})

/** "Resources and cleanup": retry after 0.5, 1, 2, then every 4 s, until 60 s have passed since the drop. */
export const RETRY_MS = [500, 1000, 2000] as const
export const RETRY_LAST_MS = 4000
export const RECONNECT_WINDOW_MS = 60_000

/** "Socket close codes": the same seat opened a newer socket, the user holds no seat, or the Worker refused the upgrade for the rate limit. None is worth a retry. */
const CLOSE_REPLACED = 4001
const CLOSE_NO_SEAT = 4003
const CLOSE_RATE_LIMITED = 4029
const OPEN = 1

const decodeFrame = Schema.decodeUnknownExit(Schema.fromJsonString(ServerMsg))
const encodeMsg = Schema.encodeSync(Schema.fromJsonString(ClientMsg))

const samePoints = (a: ReadonlyArray<PointId>, b: ReadonlyArray<PointId>) =>
	a.length === b.length && a.every((point, i) => point === b[i])

/**
 * The Room over a WebSocket. Every frame is decoded with `ServerMsg` and folded into the store's events.
 * A `seq` that is not the last plus one means a message was missed: send `room:sync` and ignore everything
 * until the snapshot arrives. Every (re)connect gets a snapshot, so nothing is ever replayed.
 */
export const roomSource = (roomId: RoomId, deps: RoomSocketDeps = browserDeps()): MatchSource => {
	const url = `${deps.origin.replace(/^http/, "ws")}/ws/room?id=${roomId}`
	const listeners = new Set<(event: MatchEvent) => void>()
	const emit = (event: MatchEvent) => listeners.forEach((listener) => listener(event))

	let socket: WebSocket | null = null
	let timer: number | null = null
	let attempt = 0 // failed tries since the drop
	let droppedAt: number | null = null
	let stopped: Extract<Connection, { kind: "closed" }>["why"] | null = null
	// The last view, kept in step by the fold. Null until the first snapshot, and the fold waits while `waiting`.
	let view: MatchView | null = null
	let waiting = true
	let clockOffset = 0 // server time minus ours, from the last snapshot

	const send = (msg: ClientMsg) => {
		if (socket?.readyState === OPEN) {
			socket.send(encodeMsg(msg))
		}
	}
	const resync = () => {
		waiting = true
		send(ClientMsg.cases["room:sync"].make({}))
	}

	const accept = (next: MatchView) => {
		view = next
		return next
	}
	/** The view after a message the fold applied. A finished game ends the match without waiting for `room:ended`. */
	const advance = (from: MatchView, changes: Partial<MatchView>) => {
		const next = { ...from, ...changes, serverNow: deps.now() + clockOffset }
		return accept(
			outcome(next.game).kind === "ongoing" ? next : { ...next, status: "ended", drawOffer: null },
		)
	}

	const fold = (msg: ServerMsg) => {
		if (ServerMsg.guards["room:snapshot"](msg)) {
			// A socket the Room closes right after accepting it (1011) never gets here, so it does not reset the schedule.
			attempt = 0
			droppedAt = null
			emit(MatchEvent.connection({ state: { kind: "live" } }))
			waiting = false
			clockOffset = msg.view.serverNow - deps.now()
			return emit(MatchEvent.snapshot({ view: accept(msg.view) }))
		}
		if (ServerMsg.guards.error(msg)) {
			// A rematch pressed too late is a normal answer. Any other `error` is a bug on one side, and the console is
			// where a developer looks for it.
			if (msg.tag === "RematchClosed") {
				return emit(MatchEvent.rematchClosed())
			}
			// oxlint-disable-next-line no-console
			return console.warn("The Room sent an error", msg)
		}
		if (ServerMsg.guards["room:moved"](msg)) {
			// The match goes on in another room, so nothing is waited for: a resync would only show the old one.
			return emit(MatchEvent.moved({ roomId: msg.newRoomId }))
		}
		if (waiting || view === null) {
			return
		}
		const current = view
		return ServerMsg.matchOrElse(
			msg,
			{
				"game:rejected": (rejected) => {
					// The Room is ahead of this client: the messages that explain it are lost.
					if (
						Predicate.isTagged(rejected.error, "StaleSeq") &&
						rejected.error.expected > current.seq
					) {
						return resync()
					}
					return emit(MatchEvent.rejected({ error: rejected.error }))
				},
				"game:turn_played": (turn) => {
					if (turn.seq !== current.seq + 1) {
						return resync()
					}
					const played = applyTurn(current.game, { seat: turn.seat, path: turn.path })
					if (
						!played.ok ||
						!samePoints(played.value.captured, turn.captured) ||
						played.value.promoted !== turn.promoted ||
						played.value.state.pendingDam?.against !== turn.pendingDam?.against ||
						played.value.state.pendingDam?.count !== turn.pendingDam?.count
					) {
						return resync()
					}
					const next = advance(current, {
						seq: turn.seq,
						game: played.value.state,
						turnDeadline: turn.turnDeadline,
						banks: { ...current.banks, [turn.seat]: turn.bank },
						// A move is the answer to a still-there check.
						afkDeadline: null,
						stats: turn.promoted ? bumpStats(current.stats, "kings", turn.seat) : current.stats,
						// "Draw offers": a turn by the seat that did not offer drops the offer.
						drawOffer: current.drawOffer === turn.seat ? current.drawOffer : null,
					})
					const { captured, promoted } = played.value
					return emit(
						MatchEvent.played({
							view: next,
							step: { kind: "turn", seat: turn.seat, path: turn.path, captured, promoted },
						}),
					)
				},
				"game:dam_claimed": (claim) => {
					if (claim.seq !== current.seq + 1) {
						return resync()
					}
					const claimed = claimDam(current.game, claim.seat, claim.points)
					if (!claimed.ok) {
						return resync()
					}
					const next = advance(current, {
						seq: claim.seq,
						game: claimed.value,
						afkDeadline: null,
						stats: bumpStats(current.stats, "dams", claim.seat),
					})
					return emit(
						MatchEvent.played({
							view: next,
							step: { kind: "dam", seat: claim.seat, points: claim.points },
						}),
					)
				},
				"game:draw_offered": (offer) => {
					if (offer.seq !== current.seq + 1) {
						return resync()
					}
					return emit(
						MatchEvent.updated({ view: advance(current, { seq: offer.seq, drawOffer: offer.by }) }),
					)
				},
				"game:presence": (presence) => {
					// "Disconnect and reconnect": a presence bumps `seq` like an action, so a gap means a missed message.
					if (presence.seq !== current.seq + 1) {
						return resync()
					}
					const next = accept({
						...current,
						seq: presence.seq,
						seats: {
							...current.seats,
							[presence.seat]: { ...current.seats[presence.seat], connected: presence.connected },
						},
					})
					return emit(
						MatchEvent.presence({
							view: next,
							seat: presence.seat,
							// The Room's clock to ours, the same shift as the snapshot's `serverNow`.
							reconnectDeadline:
								presence.reconnectDeadline === null
									? null
									: presence.reconnectDeadline - clockOffset,
						}),
					)
				},
				"game:afk": (afk) => {
					// A still-there check bumps `seq` like a presence.
					if (afk.seq !== current.seq + 1) {
						return resync()
					}
					return emit(
						MatchEvent.updated({
							view: accept({ ...current, seq: afk.seq, afkDeadline: afk.deadline }),
						}),
					)
				},
				"room:rematch_state": (state) => {
					// The ready seats are not match state, so `seq` does not move: it is the one the match ended with.
					// A client that is behind missed the end, and one that is ahead has this message from before.
					if (state.seq > current.seq) {
						return resync()
					}
					if (state.seq < current.seq) {
						return undefined
					}
					// The Room's clock to ours, the same shift as the snapshot's `serverNow`.
					const deadline = state.deadline - clockOffset
					return emit(
						MatchEvent.rematch({ ready: state.ready, deadline, closed: deadline <= deps.now() }),
					)
				},
				"room:ended": (ended) => {
					if (ended.seq !== current.seq + 1) {
						return resync()
					}
					// The engine's own end was already shown by the last `played`, so only the clock moves: an `updated` view
					// carries the Room's end time. Another end (resign, draw) has no animation and is an `ended` event.
					const shown = current.status === "ended"
					// `serverNow` becomes the end, so the match length counts to it and not to the last turn.
					const next = accept({
						...current,
						seq: ended.seq,
						status: "ended",
						drawOffer: null,
						serverNow: ended.summary.endedAt,
					})
					return shown
						? emit(MatchEvent.updated({ view: next }))
						: emit(MatchEvent.ended({ view: next, result: ended.summary.result }))
				},
			},
			// Lobby messages are not the Room's. `room:snapshot` and `error` were handled above.
			() => undefined,
		)
	}

	// The Room sends text frames only. Anything else fails to decode and resyncs.
	const onFrame = (data: string) => {
		const decoded = decodeFrame(data)
		if (Exit.isSuccess(decoded)) {
			return fold(decoded.value)
		}
		// oxlint-disable-next-line no-console -- the same developer trace as the `error` message above
		console.warn("The Room sent a frame that does not decode", data)
		resync()
	}

	const stop = (why: NonNullable<typeof stopped>) => {
		stopped = why
		emit(MatchEvent.connection({ state: { kind: "closed", why } }))
	}

	const connect = () => {
		timer = null
		const ws = new deps.WebSocket(url)
		socket = ws
		ws.onmessage = (event: MessageEvent<string>) => onFrame(event.data)
		ws.onclose = (event) => {
			socket = null
			waiting = true // the next socket opens with a snapshot
			if (event.code === CLOSE_REPLACED) {
				return stop("replaced")
			}
			if (event.code === CLOSE_NO_SEAT) {
				return stop("no_seat")
			}
			if (event.code === CLOSE_RATE_LIMITED) {
				return stop("rate_limited")
			}
			droppedAt ??= deps.now()
			if (deps.now() - droppedAt >= RECONNECT_WINDOW_MS) {
				return stop("lost")
			}
			emit(MatchEvent.connection({ state: { kind: "reconnecting" } }))
			timer = deps.setTimeout(connect, RETRY_MS[attempt] ?? RETRY_LAST_MS)
			attempt += 1
		}
	}

	const onVisibility = () => {
		if (deps.document.visibilityState !== "visible") {
			return
		}
		if (socket?.readyState === OPEN) {
			return resync()
		}
		if (
			socket !== null ||
			stopped === "replaced" ||
			stopped === "no_seat" ||
			stopped === "rate_limited"
		) {
			return
		} // still connecting, or final
		if (timer !== null) {
			deps.clearTimeout(timer)
		}
		if (stopped === "lost") {
			stopped = null
			droppedAt = null
			attempt = 0
		}
		connect()
	}

	const open = () => {
		deps.document.addEventListener("visibilitychange", onVisibility)
		connect()
	}
	const close = () => {
		deps.document.removeEventListener("visibilitychange", onVisibility)
		if (timer !== null) {
			deps.clearTimeout(timer)
		}
		timer = null
		if (socket) {
			socket.onmessage = null
			socket.onclose = null
			socket.close()
			socket = null
		}
	}

	return {
		subscribe: (onEvent) => {
			listeners.add(onEvent)
			if (listeners.size === 1) {
				open()
			}
			return () => {
				listeners.delete(onEvent)
				if (listeners.size === 0) {
					close()
				}
			}
		},
		submitTurn: (path) => {
			if (view) {
				send(ClientMsg.cases["game:turn"].make({ seq: view.seq, path }))
			}
		},
		claimDam: (points) => {
			if (view) {
				send(ClientMsg.cases["game:claim_dam"].make({ seq: view.seq, points }))
			}
		},
		resign: () => {
			if (view) {
				send(ClientMsg.cases["game:resign"].make({ seq: view.seq }))
			}
		},
		offerDraw: () => {
			if (view) {
				send(ClientMsg.cases["game:offer_draw"].make({ seq: view.seq }))
			}
		},
		answerDraw: (accept) => {
			if (view) {
				send(ClientMsg.cases["game:answer_draw"].make({ seq: view.seq, accept }))
			}
		},
		present: () => send(ClientMsg.cases["game:present"].make({})),
		rematch: () => send(ClientMsg.cases["room:rematch"].make({})),
		leave: () => send(ClientMsg.cases["room:leave"].make({})),
	}
}
