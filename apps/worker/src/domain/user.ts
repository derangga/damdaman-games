import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Option, Predicate, Schema } from "effect"
import { Profiles } from "../services/profiles.ts"
import type { Profile } from "../services/profiles.ts"
import { Sockets } from "../services/sockets.ts"
import type { Socket } from "../services/sockets.ts"
import { UserStorage } from "../services/user-storage.ts"
import type { StoredStatus } from "../services/user-storage.ts"
import { BAD_MESSAGE_WINDOW_MS, CLOSE, MAX_BAD_MESSAGES } from "./room.ts"
import { clientStatus, transition } from "./user-status.ts"

/** What one User instance keeps in memory. Hibernation drops it, and the constructor builds it again. */
type UserMemory = {
	readonly userId: UserId
	/** Times of the recent bad messages of a socket. Waking from hibernation resets the count. */
	readonly badMessages: WeakMap<object, Array<number>>
}

/** Does the user hold this match? `moveRoom` and `release` name a room, and a user in another room is not theirs to change. */
const inRoom = (current: StoredStatus, roomId: RoomId) =>
	current.status === "in_match" && current.roomId === roomId

/** `lobby:status` as the user's storage says now. `accepting` shows as `invited`. */
const lobbyStatus = Effect.fn("user.lobbyStatus")(function* () {
	const storage = yield* UserStorage
	const { status } = yield* storage.status
	const invitesIn = yield* storage.invitesIn
	const invitesOut = yield* storage.invitesOut
	const open = invitesOut.find((invite) => invite.status === "pending")
	return ServerMsg.cases["lobby:status"].make({
		status: clientStatus(status),
		invitesIn,
		inviteOut:
			open === undefined
				? null
				: { inviteId: open.inviteId, to: open.to, setup: open.setup, expiresAt: open.expiresAt },
	})
})

/** Every lobby socket of the user gets the message: one for each open tab. */
const broadcast = Effect.fn("user.broadcast")(function* (msg: ServerMsg) {
	const sockets = yield* Sockets
	yield* Effect.forEach(yield* sockets.all, (socket) => sockets.send(socket, msg))
})

const pushStatus = Effect.fn("user.pushStatus")(function* () {
	yield* broadcast(yield* lobbyStatus())
})

/**
 * The lobby socket's upgrade, forwarded by the Worker. Any number of tabs can connect. Each one is told the status
 * at once. The Worker addresses the object by the user id, so `x-user-id` has nothing left to say.
 */
const connect = Effect.fn("user.connect")(
	function* () {
		const sockets = yield* Sockets
		const { response, socket } = yield* sockets.upgrade(Option.none())
		yield* sockets.send(socket, yield* lobbyStatus())
		return response
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/**
 * `claim(roomId)`: `queued` to `in_match`, and every tab gets `lobby:status`. The same room again changes nothing and
 * sends nothing, so a repeat gets the first answer.
 * Any other room, or any other status, is `StatusConflict`.
 */
const claim = Effect.fn("user.claim")(
	function* (roomId: RoomId) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (inRoom(current, roomId)) {
			return
		}
		const status = yield* Effect.fromResult(transition(current.status, "claim"))
		yield* storage.setStatus({ status, roomId })
		yield* pushStatus()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** `notifyMatch(roomId, opponent)`: tells every tab, once the user is in that match. Anything else is a late call and does nothing. */
const notifyMatch = Effect.fn("user.notifyMatch")(
	function* (roomId: RoomId, opponent: PlayerCard) {
		const storage = yield* UserStorage
		if (inRoom(yield* storage.status, roomId)) {
			yield* broadcast(ServerMsg.cases["match:found"].make({ roomId, opponent }))
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** `moveRoom(oldId, newId)`: a rematch moves the user to the new room. A repeat finds `newId` and does nothing. */
const moveRoom = Effect.fn("user.moveRoom")(
	function* (oldId: RoomId, newId: RoomId) {
		const storage = yield* UserStorage
		if (inRoom(yield* storage.status, oldId)) {
			yield* storage.setStatus({ status: "in_match", roomId: newId })
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** `release(roomId)`: `in_match` in that room to `idle`, and every tab is told. A repeat, or another room, does nothing. */
const release = Effect.fn("user.release")(
	function* (roomId: RoomId) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (!inRoom(current, roomId)) {
			return
		}
		yield* storage.setStatus({
			status: yield* Effect.fromResult(transition(current.status, "release")),
		})
		yield* pushStatus()
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				// `inRoom` just said `in_match`, and the table has that arrow.
				StatusConflict: (e) => Effect.die(e),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

/** The profile the Worker copied from D1 at sign-in. */
const setProfile = Effect.fn("user.setProfile")(
	function* (profile: Profile) {
		yield* (yield* UserStorage).setProfile(profile)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** The stored profile. A user who has none (the sign-in call failed) loads it from D1 once and keeps it. */
const profile = Effect.fn("user.profile")(
	function* (memory: UserMemory) {
		const storage = yield* UserStorage
		const stored = yield* storage.profile
		if (Option.isSome(stored)) {
			return stored.value
		}
		const loaded = yield* Profiles.use((profiles) => profiles.load(memory.userId))
		yield* storage.setProfile(loaded)
		return loaded
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** The sender is told with the protocol's `error` message. */
const BAD_MESSAGE_REPLY = ServerMsg.cases.error.make({
	tag: "ParseError",
	message: "Not a valid lobby message",
})

/** Every bad message gets the `error` reply. The 10th in one rolling minute also closes the socket with 1008. */
const rejectBadMessage = Effect.fn("user.rejectBadMessage")(function* (
	memory: UserMemory,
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

const decodeClientMsg = Schema.decodeUnknownEffect(Schema.fromJsonString(ClientMsg))

/** A message that decodes but that no handler takes yet: the sender hears so, and nothing changes. */
const UNHANDLED_REPLY = ServerMsg.cases.error.make({
	tag: "Unhandled",
	message: "The lobby does not handle this message",
})

const webSocketMessage = Effect.fn("user.webSocketMessage")(
	function* (_memory: UserMemory, socket: Socket, data: string | ArrayBuffer) {
		const sockets = yield* Sockets
		// workerd hands over a text or a binary frame, and the schema parses the text.
		const text = Predicate.isString(data) ? data : new TextDecoder().decode(data)
		yield* decodeClientMsg(text)
		// The `queue:*` and `invite:*` handlers come with their issues and route from here.
		yield* sockets.send(socket, UNHANDLED_REPLY)
	},
	(effect, memory, socket) =>
		effect.pipe(
			Effect.catchTag("SchemaError", () => rejectBadMessage(memory, socket)),
			Effect.tapDefect(() =>
				Sockets.use((sockets) => sockets.close(socket, CLOSE.serverError, "server error")),
			),
		),
)

/**
 * The User object's methods, over the services in the context. The Durable Object calls this in its constructor,
 * which hibernation runs again, so nothing here lives only in memory.
 */
const make = Effect.fn("user.make")(function* (options: { readonly userId: UserId }) {
	const services = Context.make(UserStorage, yield* UserStorage).pipe(
		Context.add(Sockets, yield* Sockets),
		Context.add(Profiles, yield* Profiles),
	)
	const memory: UserMemory = { ...options, badMessages: new WeakMap() }
	return {
		claim: (roomId: RoomId) => claim(roomId).pipe(Effect.provideContext(services)),
		notifyMatch: (roomId: RoomId, opponent: PlayerCard) =>
			notifyMatch(roomId, opponent).pipe(Effect.provideContext(services)),
		moveRoom: (oldId: RoomId, newId: RoomId) =>
			moveRoom(oldId, newId).pipe(Effect.provideContext(services)),
		release: (roomId: RoomId) => release(roomId).pipe(Effect.provideContext(services)),
		setProfile: (card: Profile) => setProfile(card).pipe(Effect.provideContext(services)),
		/** Not an RPC method: the invite handlers need the user's own card. */
		profile: profile(memory).pipe(Effect.provideContext(services)),
		fetch: connect().pipe(Effect.provideContext(services)),
		webSocketMessage: (socket: Socket, data: string | ArrayBuffer): Effect.Effect<void> =>
			webSocketMessage(memory, socket, data).pipe(Effect.provideContext(services)),
		webSocketClose: (_socket: Socket, _code: number, _reason: string, _wasClean: boolean) =>
			Effect.void,
	}
})

/** The User object's methods. `layerUser` builds them over UserStorage, Sockets and Profiles. */
export class UserMethods extends Context.Service<
	UserMethods,
	Effect.Success<ReturnType<typeof make>>
>()("UserMethods") {}

export const layerUser = (options: Parameters<typeof make>[0]) =>
	Layer.effect(UserMethods, make(options))
