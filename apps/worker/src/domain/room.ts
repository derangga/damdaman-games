import { initialState, outcome } from "@damdaman/engine"
import type { GameState } from "@damdaman/engine"
import type { IllegalDam, IllegalTurn } from "@damdaman/protocol"
import {
	ClientMsg,
	MatchSetup,
	NotPlaying,
	OPENING_MS,
	ServerMsg,
	StaleSeq,
	START_SECONDS,
	UserId,
} from "@damdaman/protocol"
import type { MatchSummary, RoomId, Seat } from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Match, Option, Predicate, Schema } from "effect"
import { Digest } from "effect/crypto"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { Profiles } from "../services/profiles.ts"
import type { Profile } from "../services/profiles.ts"
import { Alarm } from "../services/alarm.ts"
import type { D1Failed } from "../services/db.ts"
import { History } from "../services/history.ts"
import { RoomNs } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { RoomStorage } from "../services/room-storage.ts"
import type { RoomMeta, RoomState, Seats } from "../services/room-storage.ts"
import { UserNs } from "../services/user-ns.ts"
import { Sockets } from "../services/sockets.ts"
import type { Socket } from "../services/sockets.ts"
import { applyTurnE, claimDamE } from "./engine.ts"
import { rematchRoomId } from "./ids.ts"
import { toMatchView } from "./view.ts"

export class InitConflict extends Schema.TaggedError<InitConflict>()("InitConflict", {
	message: Schema.String,
}) {}

export class RematchClosed extends Schema.TaggedError<RematchClosed>()("RematchClosed", {
	message: Schema.String,
}) {}

export const CLOSE = {
	badMessages: 1008,
	serverError: 1011,
	replaced: 4001,
	noSeat: 4003,
	rateLimited: 4029,
} as const

export const REMATCH_SECONDS = 15

export const CLEANUP_SECONDS = 3 * 24 * 60 * 60

export const RELEASE_RETRY_MS = 10_000

export const CLEANUP_RETRY_MS = 60 * 60 * 1000

const OUTBOX_BACKOFF_BASE_MS = 10_000
export const OUTBOX_BACKOFF_MAX_MS = 60 * 60 * 1000

export const outboxBackoff = (attempts: number) =>
	Math.min(OUTBOX_BACKOFF_MAX_MS, OUTBOX_BACKOFF_BASE_MS * 2 ** attempts)

export const MAX_BAD_MESSAGES = 10
export const BAD_MESSAGE_WINDOW_MS = 60_000

type RoomMemory = {
	readonly roomId: RoomId
	readonly bankSeconds: number
	readonly incrementSeconds: number
	readonly afkCheckSeconds: number
	readonly afkAnswerSeconds: number
	readonly reconnectSeconds: number
	readonly profiles: Map<UserId, Profile>
	readonly badMessages: WeakMap<object, Array<number>>
}

const seatOf = (seats: Seats, userId: UserId): Option.Option<Seat> => {
	if (seats.A === userId) {
		return Option.some("A")
	}
	if (seats.B === userId) {
		return Option.some("B")
	}
	return Option.none()
}

const sameSetup = Schema.toEquivalence(MatchSetup)

const bankOf = (memory: RoomMemory, state: RoomState, seat: Seat) =>
	Option.getOrElse(state.banks[seat], () => memory.bankSeconds * 1000)

const afkAskAt = (memory: RoomMemory, now: number) => now + memory.afkCheckSeconds * 1000

/** The first turn's deadline also holds the opening scene's time, which never reaches the bank. */
const runningBank = (memory: RoomMemory, state: RoomState, now: number) => {
	const left = (state.turnDeadline ?? now) - now
	return state.game.ply === 0 ? Math.min(left, memory.bankSeconds * 1000) : left
}

/** No `clock` row from ply 2 on means a Room from before the bank clock: the seat gets a full bank. */
const bankAfterTurn = (memory: RoomMemory, state: RoomState, seat: Seat, now: number) =>
	Option.isNone(state.banks[seat]) && state.game.ply >= 2
		? memory.bankSeconds * 1000
		: runningBank(memory, state, now) + memory.incrementSeconds * 1000

const banksAt = (memory: RoomMemory, meta: RoomMeta, state: RoomState, now: number) => {
	const left = (seat: Seat) =>
		meta.status === "playing" && state.turnDeadline !== null && state.game.turn === seat
			? Math.max(0, runningBank(memory, state, now))
			: bankOf(memory, state, seat)
	return { A: left("A"), B: left("B") }
}

const requireRoom = RoomStorage.use((storage) => storage.load).pipe(
	Effect.flatMap(
		Option.match({
			onNone: () => Effect.die("The Room has no match: init was never called"),
			onSome: Effect.succeed,
		}),
	),
)

/** Call after every write that changes a deadline. */
const rearm = Effect.fn("room.rearm")(function* () {
	const deadlines = yield* (yield* RoomStorage).deadlines
	yield* (yield* Alarm).set(
		deadlines.length === 0
			? Option.none()
			: Option.some(Math.min(...deadlines.map((deadline) => deadline.at))),
	)
})

const profileOf = (memory: RoomMemory, userId: UserId) => {
	const cached = memory.profiles.get(userId)
	return cached !== undefined
		? Effect.succeed(cached)
		: Profiles.use((profiles) => profiles.load(userId)).pipe(
				Effect.tap((profile) => Effect.sync(() => memory.profiles.set(userId, profile))),
			)
}

const init = Effect.fn("room.init")(
	function* (memory: RoomMemory, setup: MatchSetup, seats: Seats, firstSeat: Seat) {
		const storage = yield* RoomStorage
		const existing = yield* storage.load
		if (Option.isSome(existing)) {
			const { meta } = existing.value
			if (
				sameSetup(meta.setup, setup) &&
				meta.seats.A === seats.A &&
				meta.seats.B === seats.B &&
				meta.firstSeat === firstSeat
			) {
				return
			}
			return yield* new InitConflict({ message: "The Room was set up with a different match" })
		}
		const createdAt = yield* Clock.currentTimeMillis
		yield* storage.init({
			roomId: memory.roomId,
			setup,
			seats,
			firstSeat,
			game: initialState(setup.rules, firstSeat),
			createdAt,
			startDeadline: createdAt + START_SECONDS * 1000,
		})
		yield* rearm()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", (e) => Effect.die(e))),
)

/**
 * Profiles load first, because a D1 call lets other events run. Add no D1 call between reading the state and sending
 * it, or the snapshot can be older than a message this socket already got.
 */
const sendSnapshot = Effect.fn("room.sendSnapshot")(
	function* (memory: RoomMemory, socket: Socket, you: Seat) {
		const sockets = yield* Sockets
		// The seats never change after `init`, so they can be read before the profiles.
		const { meta: seated } = yield* requireRoom
		const [A, B] = yield* Effect.all([
			profileOf(memory, seated.seats.A),
			profileOf(memory, seated.seats.B),
		])
		const { meta, state } = yield* requireRoom
		const deadlines = yield* (yield* RoomStorage).deadlines
		const held = deadlines.find((d) => d.kind === "rematch")
		const afk = deadlines.find((d) => d.kind === "afk_answer")
		const connected = {
			A: (yield* sockets.bySeat("A")).length > 0,
			B: (yield* sockets.bySeat("B")).length > 0,
		}
		const now = yield* Clock.currentTimeMillis
		const view = toMatchView(meta, state, { A, B }, connected, you, now, {
			banks: banksAt(memory, meta, state, now),
			afkDeadline: afk?.at ?? null,
		})
		yield* sockets.send(socket, ServerMsg.cases["room:snapshot"].make({ view }))
		// Closed with both seats ready means the users moved. Send `room:moved` again, in case a socket missed it.
		if (meta.status === "closed" && state.rematchReady.length === 2) {
			yield* sockets.send(
				socket,
				ServerMsg.cases["room:moved"].make({ newRoomId: yield* rematchRoomId(meta.roomId) }),
			)
		}
		if (meta.status === "ended" && held !== undefined) {
			yield* sockets.send(
				socket,
				ServerMsg.cases["room:rematch_state"].make({
					seq: state.seq,
					ready: state.rematchReady,
					deadline: held.at,
				}),
			)
		}
	},
	(effect, _memory, socket) =>
		effect.pipe(
			Effect.retry({ times: 1, while: Predicate.isTagged("D1Failed") }),
			Effect.catchTags({
				D1Failed: (e) =>
					Effect.logError("profile unavailable", e).pipe(
						Effect.andThen(
							Sockets.use((sockets) =>
								sockets.close(socket, CLOSE.serverError, "profile unavailable"),
							),
						),
					),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

const connect = Effect.fn("room.connect")(
	function* (memory: RoomMemory) {
		const request = yield* HttpServerRequest.HttpServerRequest
		const userId = yield* Schema.decodeUnknownEffect(UserId)(request.headers["x-user-id"])
		const storage = yield* RoomStorage
		const sockets = yield* Sockets
		const loaded = yield* storage.load
		const seat = Option.flatMap(loaded, ({ meta }) => seatOf(meta.seats, userId))
		if (Option.isNone(seat)) {
			const { response, socket } = yield* sockets.upgrade(seat)
			yield* sockets.close(socket, CLOSE.noSeat, "no seat in this room")
			return response
		}
		// Read before accepting, or the new socket is in the list too.
		const replaced = yield* sockets.bySeat(seat.value)
		const { response, socket } = yield* sockets.upgrade(seat)
		yield* Effect.forEach(replaced, (old) =>
			sockets.close(old, CLOSE.replaced, "opened in another tab"),
		)
		const now = yield* Clock.currentTimeMillis
		yield* storage.markSeen(seat.value, {
			turnDeadline: now + memory.bankSeconds * 1000 + OPENING_MS,
			afkAt: afkAskAt(memory, now) + OPENING_MS,
		})
		const back = yield* storage.clearReconnect(seat.value)
		// A seat that left before play began has no reconnect deadline yet, and the match has just started.
		const started =
			Option.exists(loaded, ({ meta }) => meta.status === "waiting") &&
			(yield* requireRoom).meta.status === "playing"
		if (started) {
			for (const away of ["A", "B"] as const) {
				if ((yield* sockets.bySeat(away)).length === 0) {
					yield* startAwayClock(memory, away)
				}
			}
		}
		yield* rearm()
		if (started) {
			// The other seat holds a `waiting` snapshot, and nothing else tells it the match began.
			yield* Effect.forEach(yield* sockets.bySeat(other(seat.value)), (socket) =>
				sendSnapshot(memory, socket, other(seat.value)),
			)
		}
		if (Option.isSome(back)) {
			yield* sendToSeat(
				other(seat.value),
				ServerMsg.cases["game:presence"].make({
					seq: back.value,
					seat: seat.value,
					connected: true,
					reconnectDeadline: null,
				}),
			)
		}
		yield* sendSnapshot(memory, socket, seat.value)
		return response
	},
	// The Worker sets `x-user-id` itself, so a bad value is a bug.
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				SchemaError: (e) => Effect.die(e),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

/** `game:rejected` cannot carry a ParseError, so this is an `error` message. */
const BAD_MESSAGE_REPLY = ServerMsg.cases.error.make({
	tag: "ParseError",
	message: "Not a valid room message",
})

const rejectBadMessage = Effect.fn("room.rejectBadMessage")(function* (
	memory: RoomMemory,
	socket: Socket,
) {
	const now = yield* Clock.currentTimeMillis
	const recent = [
		...(memory.badMessages.get(socket.ws) ?? []).filter((at) => now - at < BAD_MESSAGE_WINDOW_MS),
		now,
	]
	memory.badMessages.set(socket.ws, recent)
	const sockets = yield* Sockets
	yield* sockets.send(socket, BAD_MESSAGE_REPLY)
	if (recent.length >= MAX_BAD_MESSAGES) {
		yield* sockets.close(socket, CLOSE.badMessages, "too many bad messages")
	}
})

const other = (seat: Seat): Seat => (seat === "A" ? "B" : "A")

const sendToSeat = Effect.fn("room.sendToSeat")(function* (seat: Seat, msg: ServerMsg) {
	const sockets = yield* Sockets
	yield* Effect.forEach(yield* sockets.bySeat(seat), (socket) => sockets.send(socket, msg))
})

const broadcast = Effect.fn("room.broadcast")(function* (msg: ServerMsg) {
	for (const seat of ["A", "B"] as const) {
		yield* sendToSeat(seat, msg)
	}
})

const requireTurnable = Effect.fn("room.requireTurnable")(function* (seq: number) {
	const room = yield* requireRoom
	if (room.meta.status !== "playing") {
		return yield* new NotPlaying({ status: room.meta.status })
	}
	if (room.state.seq !== seq) {
		return yield* new StaleSeq({ expected: room.state.seq, got: seq })
	}
	return room
})

const retryOutboxLater = Effect.fn("room.retryOutboxLater")(function* (error: D1Failed) {
	const storage = yield* RoomStorage
	const stored = yield* storage.outbox
	if (Option.isNone(stored)) {
		return
	}
	const { attempts } = stored.value
	const retryAt = (yield* Clock.currentTimeMillis) + outboxBackoff(attempts)
	yield* Effect.logWarning("history write failed", { attempts: attempts + 1, retryAt, error })
	yield* storage.retryOutbox(attempts + 1, retryAt)
})

/** Safe to repeat: the D1 write is `INSERT OR IGNORE`. */
const flushOutbox = Effect.fn("room.flushOutbox")(
	function* () {
		const storage = yield* RoomStorage
		const stored = yield* storage.outbox
		if (Option.isNone(stored)) {
			return
		}
		const { summary } = stored.value
		const unlocked = yield* History.use((history) => history.save(summary))
		yield* storage.clearOutbox
		if (summary.result.kind === "win" && unlocked.length > 0) {
			yield* sendToSeat(summary.result.winner, ServerMsg.cases["room:titles"].make({ unlocked }))
		}
	},
	(effect) =>
		effect.pipe(
			Effect.catchTag("D1Failed", (e) => retryOutboxLater(e)),
			Effect.andThen(rearm()),
		),
)

const endMatch = Effect.fn("room.endMatch")(function* (result: MatchSummary["result"]) {
	const storage = yield* RoomStorage
	const { meta, state } = yield* requireRoom
	const seq = state.seq + 1
	const endedAt = yield* Clock.currentTimeMillis
	const summary: MatchSummary = {
		roomId: meta.roomId,
		setup: meta.setup,
		seats: meta.seats,
		firstSeat: meta.firstSeat,
		result,
		turns: state.game.ply,
		// shortcut: no `playing` timestamp is stored, so the start is the room's creation, up to 20 s early (the start deadline); add a column if the history screen needs it exact.
		startedAt: meta.createdAt,
		endedAt,
	}
	// The outbox deadline is one backoff step ahead, so the alarm only writes when the inline try below failed or died.
	const rematchAt = endedAt + REMATCH_SECONDS * 1000
	yield* storage.endMatch(seq, summary, { rematchAt, outboxAt: endedAt + outboxBackoff(0) })
	yield* rearm()
	yield* broadcast(ServerMsg.cases["room:ended"].make({ seq, summary }))
	yield* broadcast(
		ServerMsg.cases["room:rematch_state"].make({ seq, ready: [], deadline: rematchAt }),
	)
	yield* flushOutbox()
})

const releaseSeat = Effect.fn("room.releaseSeat")(
	function* (userId: UserId, roomId: RoomId) {
		yield* UserNs.use((users) => users.release(userId, roomId))
		return true
	},
	(effect, userId, roomId) =>
		effect.pipe(
			Effect.catchCause((cause) =>
				Effect.logWarning("release failed", { roomId, userId, cause }).pipe(Effect.as(false)),
			),
		),
)

const releaseBoth = Effect.fn("room.releaseBoth")(function* () {
	const storage = yield* RoomStorage
	const { meta } = yield* requireRoom
	const released = yield* Effect.forEach(["A", "B"] as const, (seat) =>
		releaseSeat(meta.seats[seat], meta.roomId),
	)
	yield* released.every(Boolean)
		? storage.dropDeadline({ kind: "release", at: 0 })
		: storage.putDeadline({
				kind: "release",
				at: (yield* Clock.currentTimeMillis) + RELEASE_RETRY_MS,
			})
	yield* rearm()
})

/** A `deadline` of now in `room:rematch_state` tells clients the rematch window is over. */
const closeRoom = Effect.fn("room.closeRoom")(function* () {
	const storage = yield* RoomStorage
	const { meta, state } = yield* requireRoom
	if (meta.status !== "ended") {
		return
	}
	const now = yield* Clock.currentTimeMillis
	yield* storage.close(now + CLEANUP_SECONDS * 1000, now + RELEASE_RETRY_MS)
	// The `release` row is one retry step ahead, so a crash before the calls below leaves an alarm that makes them.
	yield* rearm()
	yield* broadcast(
		ServerMsg.cases["room:rematch_state"].make({
			seq: state.seq,
			ready: [],
			deadline: now,
		}),
	)
	yield* releaseBoth()
})

const moveSeat = Effect.fn("room.moveSeat")(
	function* (userId: UserId, oldId: RoomId, newId: RoomId) {
		yield* UserNs.use((users) => retryRpc(users.moveRoom(userId, oldId, newId)))
		return true
	},
	(effect, userId, oldId, newId) =>
		effect.pipe(
			Effect.catchCause((cause) =>
				Effect.logWarning("moveRoom failed", { oldId, newId, userId, cause }).pipe(
					Effect.as(false),
				),
			),
		),
)

/**
 * Safe to run twice: the new room's id comes from the old one, and `moveRoom` ignores a user who has moved already.
 * `room:moved` waits for both users, because one left behind would stay `in_match` here.
 * shortcut: a User object that never answers is asked again every 10 s with no limit. Stop after the new room's start
 * deadline (20 s) if that ever matters.
 */
const startRematch = Effect.fn("room.startRematch")(
	function* () {
		const storage = yield* RoomStorage
		const { meta } = yield* requireRoom
		if (meta.status !== "ended") {
			return
		}
		const newId = yield* rematchRoomId(meta.roomId)
		yield* RoomNs.use((rooms) =>
			retryRpc(rooms.init(newId, meta.setup, meta.seats, other(meta.firstSeat))),
		)
		const moved = yield* Effect.forEach(["A", "B"] as const, (seat) =>
			moveSeat(meta.seats[seat], meta.roomId, newId),
		)
		const now = yield* Clock.currentTimeMillis
		if (!moved.every(Boolean)) {
			yield* storage.putDeadline({ kind: "rematch", at: now + RELEASE_RETRY_MS })
			return yield* rearm()
		}
		if (yield* storage.closeMoved(now + CLEANUP_SECONDS * 1000)) {
			yield* rearm()
			yield* broadcast(ServerMsg.cases["room:moved"].make({ newRoomId: newId }))
		}
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				RpcFailed: (e) =>
					Effect.logWarning("rematch room not set up", e).pipe(Effect.andThen(closeRoom())),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

/** With both seats ready the users may have moved already, so a late leave must not close the room. */
const leave = Effect.fn("room.leave")(function* () {
	const { state } = yield* requireRoom
	if (state.rematchReady.length < 2) {
		yield* closeRoom()
	}
})

/** `seq` stays the same, because who is ready is not match state. */
const rematch = Effect.fn("room.rematch")(function* (seat: Seat) {
	const storage = yield* RoomStorage
	const { meta, state } = yield* requireRoom
	const window = (yield* storage.deadlines).find((held) => held.kind === "rematch")
	if (
		meta.status !== "ended" ||
		window === undefined ||
		(yield* Clock.currentTimeMillis) >= window.at
	) {
		return yield* new RematchClosed({ message: "The rematch window is closed" })
	}
	const ready = yield* storage.markRematchReady(seat)
	yield* broadcast(
		ServerMsg.cases["room:rematch_state"].make({ seq: state.seq, ready, deadline: window.at }),
	)
	if (ready.length === 2) {
		yield* startRematch()
	}
})

/** An action can arrive after the deadline but before a late alarm fires. */
const endIfTimedOut = Effect.fn("room.endIfTimedOut")(function* (state: RoomState) {
	if (state.turnDeadline === null || (yield* Clock.currentTimeMillis) < state.turnDeadline) {
		return false
	}
	yield* endMatch({ kind: "win", winner: other(state.game.turn), reason: "timeout" })
	return true
})

const endIfOver = (game: GameState) => {
	const verdict = outcome(game)
	return verdict.kind === "ongoing" ? Effect.void : endMatch(verdict)
}

const playTurn = Effect.fn("room.playTurn")(function* (
	memory: RoomMemory,
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:turn" }>,
) {
	const storage = yield* RoomStorage
	const { state } = yield* requireTurnable(msg.seq)
	if (yield* endIfTimedOut(state)) {
		return
	}
	const played = yield* applyTurnE(state.game, { seat, path: msg.path })
	const now = yield* Clock.currentTimeMillis
	const seq = state.seq + 1
	const bank = bankAfterTurn(memory, state, seat, now)
	const next = played.state.turn
	const turnDeadline = now + (next === seat ? bank : bankOf(memory, state, next))
	yield* storage.commitTurn({
		seq,
		seat,
		game: played.state,
		path: msg.path,
		captured: played.captured,
		promoted: played.promoted,
		turnDeadline,
		bank,
		afkAt: afkAskAt(memory, now),
		at: now,
	})
	yield* rearm()
	yield* broadcast(
		ServerMsg.cases["game:turn_played"].make({
			seq,
			seat,
			path: msg.path,
			captured: played.captured,
			promoted: played.promoted,
			pendingDam: played.state.pendingDam,
			turnDeadline,
			bank,
		}),
	)
	yield* endIfOver(played.state)
})

const claimDam = Effect.fn("room.claimDam")(function* (
	memory: RoomMemory,
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:claim_dam" }>,
) {
	const storage = yield* RoomStorage
	const { state } = yield* requireTurnable(msg.seq)
	if (yield* endIfTimedOut(state)) {
		return
	}
	const game = yield* claimDamE(state.game, seat, msg.points)
	const seq = state.seq + 1
	const now = yield* Clock.currentTimeMillis
	// The claim earns no increment and keeps the turn deadline: the claim and the move after it are one turn.
	yield* storage.commitDam({
		seq,
		seat,
		game,
		points: msg.points,
		afkAt: afkAskAt(memory, now),
		at: now,
	})
	yield* rearm()
	yield* broadcast(ServerMsg.cases["game:dam_claimed"].make({ seq, seat, points: msg.points }))
	yield* endIfOver(game)
})

const present = Effect.fn("room.present")(function* (memory: RoomMemory, seat: Seat) {
	const { meta, state } = yield* requireRoom
	if (meta.status !== "playing" || state.game.turn !== seat) {
		return
	}
	yield* endAfkCheck(memory, seat, yield* Clock.currentTimeMillis)
	yield* rearm()
})

const endAfkCheck = Effect.fn("room.endAfkCheck")(function* (
	memory: RoomMemory,
	seat: Seat,
	now: number,
) {
	const seq = yield* (yield* RoomStorage).answerAfk(afkAskAt(memory, now))
	if (Option.isSome(seq)) {
		yield* broadcast(ServerMsg.cases["game:afk"].make({ seq: seq.value, seat, deadline: null }))
	}
})

const resign = Effect.fn("room.resign")(function* (
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:resign" }>,
) {
	yield* requireTurnable(msg.seq)
	yield* endMatch({ kind: "win", winner: other(seat), reason: "resign" })
})

const offerDraw = Effect.fn("room.offerDraw")(function* (
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:offer_draw" }>,
) {
	const storage = yield* RoomStorage
	const { state } = yield* requireTurnable(msg.seq)
	if (state.drawOffer !== null) {
		return
	}
	const seq = state.seq + 1
	yield* storage.setDrawOffer(seq, seat)
	yield* broadcast(ServerMsg.cases["game:draw_offered"].make({ seq, by: seat }))
})

/** Declining sends a fresh snapshot, because the protocol has no decline message. */
const answerDraw = Effect.fn("room.answerDraw")(function* (
	memory: RoomMemory,
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:answer_draw" }>,
) {
	const storage = yield* RoomStorage
	const sockets = yield* Sockets
	const { state } = yield* requireTurnable(msg.seq)
	if (state.drawOffer === null || state.drawOffer === seat) {
		return
	}
	if (msg.accept) {
		return yield* endMatch({ kind: "draw", reason: "agreed" })
	}
	yield* storage.clearDrawOffer(state.seq + 1)
	for (const to of ["A", "B"] as const) {
		yield* Effect.forEach(yield* sockets.bySeat(to), (socket) => sendSnapshot(memory, socket, to))
	}
})

const reject = Effect.fn("room.reject")(
	function* (socket: Socket, error: NotPlaying | StaleSeq | IllegalTurn | IllegalDam) {
		const { state } = yield* requireRoom
		yield* Sockets.use((sockets) =>
			sockets.send(socket, ServerMsg.cases["game:rejected"].make({ seq: state.seq, error })),
		)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", (e) => Effect.die(e))),
)

const ignore = () => Effect.void

const routeToGame = Effect.fn("room.routeToGame")(
	function* (
		memory: RoomMemory,
		_socket: Socket,
		seat: Seat,
		msg: Exclude<ClientMsg, { _tag: "room:sync" }>,
	) {
		return yield* Match.valueTags(msg, {
			"game:turn": (turn) => playTurn(memory, seat, turn),
			"game:claim_dam": (claim) => claimDam(memory, seat, claim),
			"game:present": () => present(memory, seat),
			"game:resign": (resignation) => resign(seat, resignation),
			"game:offer_draw": (offer) => offerDraw(seat, offer),
			"game:answer_draw": (answer) => answerDraw(memory, seat, answer),
			"room:rematch": () => rematch(seat),
			"room:leave": () => leave(),
			// The User and the Matchmaker handle these, not the Room.
			"queue:join": ignore,
			"queue:leave": ignore,
			"invite:send": ignore,
			"invite:cancel": ignore,
			"invite:accept": ignore,
			"invite:decline": ignore,
		})
	},
	(effect, _memory, socket) =>
		effect.pipe(
			Effect.catchTags({
				NotPlaying: (e) => reject(socket, e),
				StaleSeq: (e) => reject(socket, e),
				IllegalTurn: (e) => reject(socket, e),
				IllegalDam: (e) => reject(socket, e),
				RematchClosed: (e) =>
					Sockets.use((sockets) =>
						sockets.send(socket, ServerMsg.cases.error.make({ tag: e._tag, message: e.message })),
					),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

const decodeClientMsg = Schema.decodeUnknownEffect(Schema.fromJsonString(ClientMsg))

const webSocketMessage = Effect.fn("room.webSocketMessage")(
	function* (memory: RoomMemory, socket: Socket, data: string | ArrayBuffer) {
		const sockets = yield* Sockets
		const text = Predicate.isString(data) ? data : new TextDecoder().decode(data)
		const msg = yield* decodeClientMsg(text)
		const seat = yield* sockets.seatOf(socket)
		if (Option.isNone(seat)) {
			return
		}
		if (ClientMsg.guards["room:sync"](msg)) {
			return yield* sendSnapshot(memory, socket, seat.value)
		}
		yield* routeToGame(memory, socket, seat.value, msg)
	},
	(effect, memory, socket) =>
		effect.pipe(
			Effect.catchTag("SchemaError", () => rejectBadMessage(memory, socket)),
			// A defect does not restart the Room, so the sender would wait forever. The close makes the client reconnect.
			Effect.tapDefect(() =>
				Sockets.use((sockets) => sockets.close(socket, CLOSE.serverError, "server error")),
			),
		),
)

const startAwayClock = Effect.fn("room.startAwayClock")(function* (memory: RoomMemory, seat: Seat) {
	const storage = yield* RoomStorage
	const held = (yield* storage.deadlines).some(
		(deadline) => deadline.kind === "reconnect" && deadline.seat === seat,
	)
	if (held) {
		return
	}
	const reconnectDeadline = (yield* Clock.currentTimeMillis) + memory.reconnectSeconds * 1000
	const seq = yield* storage.startReconnect(seat, reconnectDeadline)
	yield* sendToSeat(
		other(seat),
		ServerMsg.cases["game:presence"].make({
			seq,
			seat,
			connected: false,
			reconnectDeadline,
		}),
	)
})

const webSocketClose = Effect.fn("room.webSocketClose")(
	function* (memory: RoomMemory, socket: Socket) {
		const sockets = yield* Sockets
		const seat = yield* sockets.seatOf(socket)
		if (Option.isNone(seat)) {
			return
		}
		const { meta } = yield* requireRoom
		if (meta.status !== "playing") {
			return
		}
		// The closing socket may still be listed, so it is left out by identity.
		const others = (yield* sockets.bySeat(seat.value)).filter((open) => open.ws !== socket.ws)
		if (others.length > 0) {
			return
		}
		yield* startAwayClock(memory, seat.value)
		yield* rearm()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", (e) => Effect.die(e))),
)

/** Each deadline is checked against the saved match, so a late or repeated alarm changes nothing. */
const alarm = Effect.fn("room.alarm")(
	function* (memory: RoomMemory) {
		const storage = yield* RoomStorage
		const sockets = yield* Sockets
		const now = yield* Clock.currentTimeMillis
		const due = (yield* storage.deadlines).filter((deadline) => deadline.at <= now)
		for (const deadline of due) {
			const { meta, state } = yield* requireRoom
			switch (deadline.kind) {
				case "start":
					if (meta.status === "waiting") {
						yield* endMatch({ kind: "aborted" })
						// No rematch after a no-show: this frees both users now, so the one who came can queue again.
						yield* closeRoom()
					} else {
						yield* storage.dropDeadline(deadline)
					}
					break
				case "turn":
					if (meta.status !== "playing" || state.turnDeadline === null) {
						yield* storage.dropDeadline(deadline)
					} else if (state.turnDeadline <= now) {
						yield* endMatch({ kind: "win", winner: other(state.game.turn), reason: "timeout" })
					} else {
						// The saved deadline decides, so a row that disagrees with it is written again.
						yield* storage.putDeadline({ kind: "turn", at: state.turnDeadline })
					}
					break
				case "afk_ask":
					if (meta.status !== "playing") {
						yield* storage.dropDeadline(deadline)
					} else if ((yield* sockets.bySeat(state.game.turn)).length === 0) {
						// The reconnect deadline covers a seat with no socket.
						yield* storage.putDeadline({ kind: "afk_ask", at: afkAskAt(memory, now) })
					} else {
						const answerAt = now + memory.afkAnswerSeconds * 1000
						const seq = yield* storage.askAfk(answerAt)
						yield* broadcast(
							ServerMsg.cases["game:afk"].make({ seq, seat: state.game.turn, deadline: answerAt }),
						)
					}
					break
				case "afk_answer":
					if (meta.status !== "playing") {
						yield* storage.dropDeadline(deadline)
					} else if ((yield* sockets.bySeat(state.game.turn)).length === 0) {
						// The seat dropped after it was asked: the reconnect deadline covers it, so the check ends unanswered.
						yield* endAfkCheck(memory, state.game.turn, now)
					} else {
						yield* endMatch({ kind: "win", winner: other(state.game.turn), reason: "abandoned" })
					}
					break
				case "reconnect":
					yield* meta.status === "playing" && (yield* sockets.bySeat(deadline.seat)).length === 0
						? endMatch({ kind: "win", winner: other(deadline.seat), reason: "disconnect" })
						: storage.dropDeadline(deadline)
					break
				case "rematch":
					// Both seats ready: the move is stuck on a failed call, and this is its retry.
					if (meta.status !== "ended") {
						yield* storage.dropDeadline(deadline)
					} else if (state.rematchReady.length === 2) {
						yield* startRematch()
					} else {
						yield* closeRoom()
					}
					break
				case "outbox":
					yield* Option.isSome(yield* storage.outbox)
						? flushOutbox()
						: storage.dropDeadline(deadline)
					break
				case "release":
					yield* meta.status === "closed" ? releaseBoth() : storage.dropDeadline(deadline)
					break
				case "cleanup":
					if (meta.status !== "closed") {
						yield* storage.dropDeadline(deadline)
					} else if (
						Option.isSome(yield* storage.outbox) ||
						(yield* storage.deadlines).some((held) => held.kind === "release")
					) {
						yield* storage.putDeadline({ kind: "cleanup", at: now + CLEANUP_RETRY_MS })
					} else {
						yield* storage.deleteAll
						// This instance lives on, so it gets empty tables back: a late event finds no match instead of no table.
						yield* storage.migrate
						// Older compatibility dates keep the alarm through `deleteAll`.
						return yield* (yield* Alarm).set(Option.none())
					}
					break
				default:
					return yield* Effect.die(
						`Unhandled deadline: ${JSON.stringify(deadline satisfies never)}`,
					)
			}
		}
		yield* rearm()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", (e) => Effect.die(e))),
)

/** Runs again after every hibernation, so only caches may live in memory. */
const make = Effect.fn("room.make")(function* (options: {
	readonly roomId: RoomId
	readonly bankSeconds: number
	readonly incrementSeconds: number
	readonly afkCheckSeconds: number
	readonly afkAnswerSeconds: number
	readonly reconnectSeconds: number
}) {
	const storage = yield* RoomStorage
	const services = Context.make(RoomStorage, storage).pipe(
		Context.add(Alarm, yield* Alarm),
		Context.add(Sockets, yield* Sockets),
		Context.add(Profiles, yield* Profiles),
		Context.add(History, yield* History),
		Context.add(UserNs, yield* UserNs),
		Context.add(RoomNs, yield* RoomNs),
		Context.add(Digest.Digest, yield* Digest.Digest),
	)
	yield* storage.migrate.pipe(Effect.orDie)
	const memory: RoomMemory = {
		...options,
		profiles: new Map(),
		badMessages: new WeakMap(),
	}
	return {
		init: (setup: MatchSetup, seats: Seats, firstSeat: Seat) =>
			init(memory, setup, seats, firstSeat).pipe(Effect.provideContext(services)),
		fetch: connect(memory).pipe(Effect.provideContext(services)),
		webSocketMessage: (socket: Socket, data: string | ArrayBuffer): Effect.Effect<void> =>
			webSocketMessage(memory, socket, data).pipe(Effect.provideContext(services)),
		alarm: () => alarm(memory).pipe(Effect.provideContext(services)),
		webSocketClose: (socket: Socket, _code: number, _reason: string, _wasClean: boolean) =>
			webSocketClose(memory, socket).pipe(Effect.provideContext(services)),
	}
})

export class RoomMethods extends Context.Service<
	RoomMethods,
	Effect.Success<ReturnType<typeof make>>
>()("RoomMethods") {}

export const layerRoom = (options: Parameters<typeof make>[0]) =>
	Layer.effect(RoomMethods, make(options))
