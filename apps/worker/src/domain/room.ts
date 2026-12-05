import { initialState } from "@damdaman/engine"
import {
	ClientMsg,
	MatchSetup,
	UserId,
	type RoomId,
	type Seat,
	type ServerMsg,
} from "@damdaman/protocol"
import { Clock, Context, Effect, Option, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { Profiles, type Profile } from "../services/profiles.ts"
import { RoomStorage, type Seats } from "../services/room-storage.ts"
import { Sockets, type Socket } from "../services/sockets.ts"
import { toMatchView } from "./view.ts"

/** `init` was called again with a different setup, seats or first seat. The Room keeps its first match. */
export class InitConflict extends Schema.TaggedError<InitConflict>()("InitConflict", {
	message: Schema.String,
}) {}

/** Socket close codes ("Socket close codes" in the system reference). 1011 is the standard "server error". */
export const CLOSE = {
	badMessages: 1008,
	profileFailed: 1011,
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
	readonly badMessages: WeakMap<object, number[]>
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
			)
				return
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
 */
const sendSnapshot = Effect.fn("room.sendSnapshot")(
	function* (memory: RoomMemory, socket: Socket, you: Seat) {
		const sockets = yield* Sockets
		const { meta, state } = yield* requireRoom
		const [A, B] = yield* Effect.all([
			profileOf(memory, meta.seats.A),
			profileOf(memory, meta.seats.B),
		])
		const connected = {
			A: (yield* sockets.bySeat("A")).length > 0,
			B: (yield* sockets.bySeat("B")).length > 0,
		}
		const view = toMatchView(meta, state, { A, B }, connected, you, yield* Clock.currentTimeMillis)
		yield* sockets.send(socket, { _tag: "room:snapshot", view } satisfies ServerMsg)
	},
	(effect, _memory, socket) =>
		effect.pipe(
			Effect.retry({ times: 1, while: (error) => error._tag === "D1Failed" }),
			Effect.catchTags({
				D1Failed: () =>
					Sockets.use((sockets) =>
						sockets.close(socket, CLOSE.profileFailed, "profile unavailable"),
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
const BAD_MESSAGE_REPLY: ServerMsg = {
	_tag: "error",
	tag: "ParseError",
	message: "Not a valid room message",
}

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
	if (recent.length >= MAX_BAD_MESSAGES)
		yield* sockets.close(socket, CLOSE.badMessages, "too many bad messages")
})

/** `game:*`, `room:rematch` and `room:leave` come with the game actions (#33) and later issues. */
const routeToGame = (_seat: Seat, _msg: Exclude<ClientMsg, { _tag: "room:sync" }>) => Effect.void

const webSocketMessage = Effect.fn("room.webSocketMessage")(
	function* (memory: RoomMemory, socket: Socket, data: string | ArrayBuffer) {
		const sockets = yield* Sockets
		const text = typeof data === "string" ? data : new TextDecoder().decode(data)
		const msg = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ClientMsg))(text)
		const seat = yield* sockets.seatOf(socket)
		// A socket with no seat is already closed with 4003, so there is nobody to answer.
		if (Option.isNone(seat)) return
		if (msg._tag === "room:sync") return yield* sendSnapshot(memory, socket, seat.value)
		yield* routeToGame(seat.value, msg)
	},
	(effect, memory, socket) =>
		effect.pipe(Effect.catchTag("SchemaError", () => rejectBadMessage(memory, socket))),
)

/**
 * The Room's methods, over the services in the context. The Durable Object calls this in its constructor, which
 * hibernation runs again, so the tables are created here and nothing else lives only in memory.
 */
export const makeRoom = Effect.fn("room.make")(function* (options: {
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
		webSocketMessage: (socket: Socket, data: string | ArrayBuffer) =>
			webSocketMessage(memory, socket, data).pipe(Effect.provideContext(services)),
		// Presence (game:presence, the reconnect deadline) comes with the Phase 5 timers.
		webSocketClose: (_socket: Socket, _code: number, _reason: string, _wasClean: boolean) =>
			Effect.void,
	}
})
