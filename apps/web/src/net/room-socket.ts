import { applyTurn, claimDam, outcome } from "@damdaman/engine"
import type { PointId } from "@damdaman/engine"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { RoomId } from "@damdaman/protocol"
import { Exit, Schema } from "effect"
import type { Connection, MatchEvent, MatchSource, MatchView } from "../match/types"

/** What the socket needs from the browser. Tests swap in fakes. */
export type RoomSocketDeps = {
	origin: string
	WebSocket: typeof WebSocket
	setTimeout: (run: () => void, ms: number) => unknown
	clearTimeout: (handle: unknown) => void
	now: () => number
	document: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">
}

export const browserDeps = (): RoomSocketDeps => ({
	origin: location.origin,
	WebSocket,
	setTimeout: (run, ms) => window.setTimeout(run, ms),
	clearTimeout: (handle) => window.clearTimeout(handle as number),
	now: () => Date.now(),
	document,
})

/** "Resources and cleanup": retry after 0.5, 1, 2, then every 4 s, until 60 s have passed since the drop. */
export const RETRY_MS = [500, 1000, 2000] as const
export const RETRY_LAST_MS = 4000
export const RECONNECT_WINDOW_MS = 60_000

/** "Socket close codes": the same seat opened a newer socket, or the user holds no seat. Neither is worth a retry. */
const CLOSE_REPLACED = 4001
const CLOSE_NO_SEAT = 4003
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
	let timer: unknown = null
	let attempt = 0 // failed tries since the drop
	let droppedAt: number | null = null
	let stopped: Extract<Connection, { kind: "closed" }>["why"] | null = null
	// The last view, kept in step by the fold. Null until the first snapshot, and the fold waits while `waiting`.
	let view: MatchView | null = null
	let waiting = true
	let clockOffset = 0 // server time minus ours, from the last snapshot

	const send = (msg: ClientMsg) => {
		if (socket?.readyState === OPEN) socket.send(encodeMsg(msg))
	}
	const resync = () => {
		waiting = true
		send({ _tag: "room:sync" })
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
		if (msg._tag === "room:snapshot") {
			// A socket the Room closes right after accepting it (1011) never gets here, so it does not reset the schedule.
			attempt = 0
			droppedAt = null
			emit({ _tag: "connection", state: { kind: "live" } })
			waiting = false
			clockOffset = msg.view.serverNow - deps.now()
			return emit({ _tag: "snapshot", view: accept(msg.view) })
		}
		if (msg._tag === "error") return console.warn("The Room sent an error", msg)
		if (waiting || view === null) return
		switch (msg._tag) {
			case "game:rejected":
				// The Room is ahead of this client: the messages that explain it are lost.
				if (msg.error._tag === "StaleSeq" && msg.error.expected > view.seq) return resync()
				return emit({ _tag: "rejected", error: msg.error })
			case "game:turn_played": {
				if (msg.seq !== view.seq + 1) return resync()
				const played = applyTurn(view.game, { seat: msg.seat, path: msg.path })
				if (
					!played.ok ||
					!samePoints(played.value.captured, msg.captured) ||
					played.value.promoted !== msg.promoted ||
					played.value.state.pendingDam?.against !== msg.pendingDam?.against ||
					played.value.state.pendingDam?.count !== msg.pendingDam?.count
				)
					return resync()
				const next = advance(view, {
					seq: msg.seq,
					game: played.value.state,
					turnDeadline: msg.turnDeadline,
					// "Draw offers": a turn by the seat that did not offer drops the offer.
					drawOffer: view.drawOffer === msg.seat ? view.drawOffer : null,
				})
				const { captured, promoted } = played.value
				return emit({
					_tag: "played",
					view: next,
					step: { kind: "turn", seat: msg.seat, path: msg.path, captured, promoted },
				})
			}
			case "game:dam_claimed": {
				if (msg.seq !== view.seq + 1) return resync()
				const claimed = claimDam(view.game, msg.seat, msg.points)
				if (!claimed.ok) return resync()
				const next = advance(view, { seq: msg.seq, game: claimed.value })
				return emit({
					_tag: "played",
					view: next,
					step: { kind: "dam", seat: msg.seat, points: msg.points },
				})
			}
			case "game:draw_offered":
				if (msg.seq !== view.seq + 1) return resync()
				return emit({ _tag: "updated", view: advance(view, { seq: msg.seq, drawOffer: msg.by }) })
			case "room:ended": {
				if (msg.seq !== view.seq + 1) return resync()
				// The engine's own end was already shown by the last `played`. Another end (resign, draw) has no animation.
				const shown = view.status === "ended"
				const next = accept({ ...view, seq: msg.seq, status: "ended", drawOffer: null })
				return shown ? undefined : emit({ _tag: "updated", view: next })
			}
			// shortcut: presence, rematch and lobby messages are Phase 4 and 5. Ignoring one that bumps `seq` makes the next turn a gap, and the gap sends room:sync.
			default:
				return
		}
	}

	const onFrame = (data: unknown) => {
		const decoded = typeof data === "string" ? decodeFrame(data) : null
		if (decoded !== null && Exit.isSuccess(decoded)) return fold(decoded.value)
		console.warn("The Room sent a frame that does not decode", data)
		resync()
	}

	const stop = (why: NonNullable<typeof stopped>) => {
		stopped = why
		emit({ _tag: "connection", state: { kind: "closed", why } })
	}

	const connect = () => {
		timer = null
		const ws = new deps.WebSocket(url)
		socket = ws
		ws.onmessage = (event) => onFrame(event.data)
		ws.onclose = (event) => {
			socket = null
			waiting = true // the next socket opens with a snapshot
			if (event.code === CLOSE_REPLACED) return stop("replaced")
			if (event.code === CLOSE_NO_SEAT) return stop("no_seat")
			droppedAt ??= deps.now()
			if (deps.now() - droppedAt >= RECONNECT_WINDOW_MS) return stop("lost")
			emit({ _tag: "connection", state: { kind: "reconnecting" } })
			timer = deps.setTimeout(connect, RETRY_MS[attempt] ?? RETRY_LAST_MS)
			attempt += 1
		}
	}

	const onVisibility = () => {
		if (deps.document.visibilityState !== "visible") return
		if (socket?.readyState === OPEN) return resync()
		if (socket !== null || stopped === "replaced" || stopped === "no_seat") return // still connecting, or final
		if (timer !== null) deps.clearTimeout(timer)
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
		if (timer !== null) deps.clearTimeout(timer)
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
			if (listeners.size === 1) open()
			return () => {
				listeners.delete(onEvent)
				if (listeners.size === 0) close()
			}
		},
		submitTurn: (path) => {
			if (view) send({ _tag: "game:turn", seq: view.seq, path })
		},
		claimDam: (points) => {
			if (view) send({ _tag: "game:claim_dam", seq: view.seq, points })
		},
	}
}
