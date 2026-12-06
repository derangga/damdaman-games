import { initialState, outcome } from "@damdaman/engine"
import type { GameState } from "@damdaman/engine"
import type { IllegalDam, IllegalTurn } from "@damdaman/protocol"
import { ClientMsg, MatchSetup, NotPlaying, ServerMsg, StaleSeq, UserId } from "@damdaman/protocol"
import type { MatchSummary, RoomId, Seat } from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Match, Option, Predicate, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { Profiles } from "../services/profiles.ts"
import type { Profile } from "../services/profiles.ts"
import { RoomStorage } from "../services/room-storage.ts"
import type { Seats } from "../services/room-storage.ts"
import { Sockets } from "../services/sockets.ts"
import type { Socket } from "../services/sockets.ts"
import { applyTurnE, claimDamE } from "./engine.ts"
import { toMatchView } from "./view.ts"

/** `init` was called again with a different setup, seats or first seat. The Room keeps its first match. */
export class InitConflict extends Schema.TaggedError<InitConflict>()("InitConflict", {
	message: Schema.String,
}) {}

/** Socket close codes ("Socket close codes" in the system reference). 1011 is the standard "server error". */
export const CLOSE = {
	badMessages: 1008,
	serverError: 1011,
	replaced: 4001,
	noSeat: 4003,
} as const

export const MAX_BAD_MESSAGES = 10
export const BAD_MESSAGE_WINDOW_MS = 60_000

/** What one Room instance keeps in memory. Hibernation drops it, and the constructor builds it again. */
type RoomMemory = {
	readonly roomId: RoomId
	readonly turnSeconds: number
	readonly profiles: Map<UserId, Profile>
	/** Times of the recent bad messages of a socket. Waking from hibernation resets the count. */
	readonly badMessages: WeakMap<object, Array<number>>
}

const seatOf = (seats: Seats, userId: UserId): Option.Option<Seat> =>
	seats.A === userId ? Option.some("A") : seats.B === userId ? Option.some("B") : Option.none()

const sameSetup = Schema.toEquivalence(MatchSetup)

/** A Room with no `meta` was never set up. Only `init` makes one, so a missing row here is a bug. */
const requireRoom = RoomStorage.use((storage) => storage.load).pipe(
	Effect.flatMap(
		Option.match({
			onNone: () => Effect.die("The Room has no match: init was never called"),
			onSome: Effect.succeed,
		}),
	),
)

const profileOf = (memory: RoomMemory, userId: UserId) => {
	const cached = memory.profiles.get(userId)
	return cached !== undefined
		? Effect.succeed(cached)
		: Profiles.use((profiles) => profiles.load(userId)).pipe(
				Effect.tap((profile) => Effect.sync(() => memory.profiles.set(userId, profile))),
			)
}

/** `init(setup, seats, firstSeat)`. Safe to receive twice: the same match is a no-op, another one is `InitConflict`. */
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
		yield* storage.init({
			roomId: memory.roomId,
			setup,
			seats,
			firstSeat,
			game: initialState(setup.rules, firstSeat),
			createdAt: yield* Clock.currentTimeMillis,
		})
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", (e) => Effect.die(e))),
)

/**
 * `room:snapshot` for one socket: the whole match, from storage. A profile that cannot be read after one retry
 * closes the socket with 1011, and the client reconnects.
 * The profiles load first, because a D1 call lets other events run, and a turn can commit and broadcast meanwhile.
 * The state is read after that, with nothing awaited between the read and the send, so the snapshot is never older
 * than a message this socket has already been sent.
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
		const connected = {
			A: (yield* sockets.bySeat("A")).length > 0,
			B: (yield* sockets.bySeat("B")).length > 0,
		}
		const view = toMatchView(meta, state, { A, B }, connected, you, yield* Clock.currentTimeMillis)
		yield* sockets.send(socket, ServerMsg.cases["room:snapshot"].make({ view }))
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

/**
 * The socket upgrade, forwarded by the Worker with `x-user-id`. A player gets a snapshot. A second socket for a seat
 * replaces the first, which closes with 4001. A user with no seat gets a socket that closes with 4003.
 */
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
		// Seam for Phase 5: the start, turn and reconnect deadlines (`deadlines` table, one alarm) hook in here.
		yield* storage.markSeen(
			seat.value,
			(yield* Clock.currentTimeMillis) + memory.turnSeconds * 1000,
		)
		yield* sendSnapshot(memory, socket, seat.value)
		return response
	},
	// The Worker sets `x-user-id` itself, and a bad value or a failed write is a bug, not a client error.
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				SchemaError: (e) => Effect.die(e),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

/** The sender is told with the protocol's `error` message (`game:rejected` cannot carry a ParseError). */
const BAD_MESSAGE_REPLY = ServerMsg.cases.error.make({
	tag: "ParseError",
	message: "Not a valid room message",
})

/** Every bad message gets the `error` reply. The 10th in one rolling minute also closes the socket with 1008. */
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

/** Sends to every open socket of both seats. */
const broadcast = Effect.fn("room.broadcast")(function* (msg: ServerMsg) {
	const sockets = yield* Sockets
	for (const seat of ["A", "B"] as const) {
		yield* Effect.forEach(yield* sockets.bySeat(seat), (socket) => sockets.send(socket, msg))
	}
})

/** The match as stored, once its status is `playing` and the action's `seq` is the stored one. */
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

/**
 * Ends the match in one storage transaction, then tells both seats with `room:ended`.
 * Seam for Phase 5: the rematch deadline, the alarm and the D1 history write from the outbox hook in here.
 */
const endMatch = Effect.fn("room.endMatch")(function* (result: MatchSummary["result"]) {
	const storage = yield* RoomStorage
	const { meta, state } = yield* requireRoom
	const seq = state.seq + 1
	const summary: MatchSummary = {
		roomId: meta.roomId,
		setup: meta.setup,
		seats: meta.seats,
		firstSeat: meta.firstSeat,
		result,
		turns: state.game.ply,
		// shortcut: no `playing` timestamp is stored, so the start is the room's creation, up to 30 s early (the start deadline); add a column if the history screen needs it exact.
		startedAt: meta.createdAt,
		endedAt: yield* Clock.currentTimeMillis,
	}
	yield* storage.endMatch(seq, summary)
	yield* broadcast(ServerMsg.cases["room:ended"].make({ seq, summary }))
})

/** After a turn or a DAM claim: the engine's verdict ends the match, or nothing happens. */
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
	const played = yield* applyTurnE(state.game, { seat, path: msg.path })
	const now = yield* Clock.currentTimeMillis
	const seq = state.seq + 1
	const turnDeadline = now + memory.turnSeconds * 1000
	yield* storage.commitTurn({
		seq,
		seat,
		game: played.state,
		path: msg.path,
		captured: played.captured,
		turnDeadline,
		at: now,
	})
	yield* broadcast(
		ServerMsg.cases["game:turn_played"].make({
			seq,
			seat,
			path: msg.path,
			captured: played.captured,
			promoted: played.promoted,
			pendingDam: played.state.pendingDam,
			turnDeadline,
		}),
	)
	yield* endIfOver(played.state)
})

const claimDam = Effect.fn("room.claimDam")(function* (
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:claim_dam" }>,
) {
	const storage = yield* RoomStorage
	const { state } = yield* requireTurnable(msg.seq)
	const game = yield* claimDamE(state.game, seat, msg.points)
	const seq = state.seq + 1
	yield* storage.commitDam({
		seq,
		seat,
		game,
		points: msg.points,
		at: yield* Clock.currentTimeMillis,
	})
	yield* broadcast(ServerMsg.cases["game:dam_claimed"].make({ seq, seat, points: msg.points }))
	yield* endIfOver(game)
})

const resign = Effect.fn("room.resign")(function* (
	seat: Seat,
	msg: Extract<ClientMsg, { _tag: "game:resign" }>,
) {
	yield* requireTurnable(msg.seq)
	yield* endMatch({ kind: "win", winner: other(seat), reason: "resign" })
})

/** An offer while one is pending changes nothing and gets no reply. */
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

/**
 * Only the seat that did not offer can answer, and only while an offer is pending. Anything else changes nothing and
 * gets no reply. Accepting ends the match. Declining sends a fresh snapshot to both seats: the protocol has no decline message.
 */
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

/** Only the sender hears a rejection, with the seq the Room holds now. */
const reject = Effect.fn("room.reject")(
	function* (socket: Socket, error: NotPlaying | StaleSeq | IllegalTurn | IllegalDam) {
		const { state } = yield* requireRoom
		yield* Sockets.use((sockets) =>
			sockets.send(socket, ServerMsg.cases["game:rejected"].make({ seq: state.seq, error })),
		)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", (e) => Effect.die(e))),
)

// A client message the Room has no part in.
const ignore = () => Effect.void

/** `game:*` actions. `room:rematch` and `room:leave` come with Phase 5. */
const routeToGame = Effect.fn("room.routeToGame")(
	function* (
		memory: RoomMemory,
		_socket: Socket,
		seat: Seat,
		msg: Exclude<ClientMsg, { _tag: "room:sync" }>,
	) {
		return yield* Match.valueTags(msg, {
			"game:turn": (turn) => playTurn(memory, seat, turn),
			"game:claim_dam": (claim) => claimDam(seat, claim),
			"game:resign": (resignation) => resign(seat, resignation),
			"game:offer_draw": (offer) => offerDraw(seat, offer),
			"game:answer_draw": (answer) => answerDraw(memory, seat, answer),
			// Phase 5
			"room:rematch": ignore,
			"room:leave": ignore,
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
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

const decodeClientMsg = Schema.decodeUnknownEffect(Schema.fromJsonString(ClientMsg))

const webSocketMessage = Effect.fn("room.webSocketMessage")(
	function* (memory: RoomMemory, socket: Socket, data: string | ArrayBuffer) {
		const sockets = yield* Sockets
		// workerd hands over a text or a binary frame, and the schema parses the text.
		const text = Predicate.isString(data) ? data : new TextDecoder().decode(data)
		const msg = yield* decodeClientMsg(text)
		const seat = yield* sockets.seatOf(socket)
		// A socket with no seat is already closed with 4003, so there is nobody to answer.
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

/**
 * The Room's methods, over the services in the context. The Durable Object calls this in its constructor, which
 * hibernation runs again, so the tables are created here and nothing else lives only in memory.
 */
const make = Effect.fn("room.make")(function* (options: {
	readonly roomId: RoomId
	readonly turnSeconds: number
}) {
	const storage = yield* RoomStorage
	const services = Context.make(RoomStorage, storage).pipe(
		Context.add(Sockets, yield* Sockets),
		Context.add(Profiles, yield* Profiles),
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
		// Presence (game:presence, the reconnect deadline) comes with the Phase 5 timers.
		webSocketClose: (_socket: Socket, _code: number, _reason: string, _wasClean: boolean) =>
			Effect.void,
	}
})

/** The Room's methods. `layerRoom` builds them over RoomStorage, Sockets and Profiles. */
export class RoomMethods extends Context.Service<
	RoomMethods,
	Effect.Success<ReturnType<typeof make>>
>()("RoomMethods") {}

export const layerRoom = (options: Parameters<typeof make>[0]) =>
	Layer.effect(RoomMethods, make(options))
