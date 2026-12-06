import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Match, Option, Predicate, Schema } from "effect"
import { MatchmakerNs } from "../services/matchmaker-ns.ts"
import { Profiles } from "../services/profiles.ts"
import type { Profile } from "../services/profiles.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { Sockets } from "../services/sockets.ts"
import type { Socket } from "../services/sockets.ts"
import { UserStorage } from "../services/user-storage.ts"
import type { StoredStatus } from "../services/user-storage.ts"
import { mmKey } from "./matchmaker-key.ts"
import type { MmKey, MmParts } from "./matchmaker-key.ts"
import { BAD_MESSAGE_WINDOW_MS, CLOSE, MAX_BAD_MESSAGES } from "./room.ts"
import { clientStatus, StatusConflict, transition } from "./user-status.ts"

/** What one User instance keeps in memory. Hibernation drops it, and the constructor builds it again. */
type UserMemory = {
	readonly userId: UserId
	/** Times of the recent bad messages of a socket. Waking from hibernation resets the count. */
	readonly badMessages: WeakMap<object, Array<number>>
}

/** Does the user hold this match? `moveRoom` and `release` name a room, and a user in another room is not theirs to change. */
const inRoom = (current: StoredStatus, roomId: RoomId) =>
	current.status === "in_match" && current.roomId === roomId

/** The `queue` of a status, for a write that keeps it. */
const keepQueue = (current: StoredStatus) =>
	current.queue === undefined ? {} : { queue: current.queue }

/** The user's own card, as the opponent sees it. A user in the queue has the lobby open, so they show as connected. */
const cardOf = (memory: UserMemory, own: Profile): PlayerCard => ({
	userId: memory.userId,
	name: own.name,
	avatarUrl: own.avatarUrl,
	connected: true,
})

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

/** A claim that no `notifyMatch` follows is stale after this long, and expires at the next event after it. The Room's own start deadline takes over from `notifyMatch`. */
const CLAIM_TTL_MS = 30_000

/**
 * A user who is `in_match` with no saved opponent, more than 30 seconds after the claim, holds a room that never
 * started: the claim's answer was lost, an `unclaim` or `release` failed, or the Matchmaker went away before
 * `notifyMatch`. The user goes to `idle` and every tab is told. It is lazy: it runs at the next lobby connect, lobby
 * message or claim after the 30 seconds, and sets no alarm. #44 adds the User alarm and puts the claim deadline on it.
 */
const expireStaleClaim = Effect.fn("user.expireStaleClaim")(
	function* () {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (
			current.status !== "in_match" ||
			current.opponent !== undefined ||
			current.claimedAt === undefined
		) {
			return
		}
		const now = yield* Clock.currentTimeMillis
		if (now - current.claimedAt <= CLAIM_TTL_MS) {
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
				// The status was just `in_match`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/**
 * The lobby socket's upgrade, forwarded by the Worker. Any number of tabs can connect. Each one is told the status
 * at once. The Worker addresses the object by the user id, so `x-user-id` has nothing left to say.
 */
const connect = Effect.fn("user.connect")(
	function* () {
		yield* expireStaleClaim()
		const sockets = yield* Sockets
		const { response, socket } = yield* sockets.upgrade(Option.none())
		yield* sockets.send(socket, yield* lobbyStatus())
		// `notifyMatch` saved the match, so a tab that opens after it still learns the room.
		const { status, roomId, opponent } = yield* (yield* UserStorage).status
		if (status === "in_match" && roomId !== undefined && opponent !== undefined) {
			yield* sockets.send(socket, ServerMsg.cases["match:found"].make({ roomId, opponent }))
		}
		return response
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

/**
 * `claim(roomId)`: `queued` to `in_match`, and every tab gets `lobby:status`. The answer is the user's own card, which
 * the Matchmaker hands to the opponent. The same room again changes nothing, sends nothing, and answers with the card
 * again. Any other room, any other status, and `queued` on another Matchmaker than `key` are `StatusConflict`.
 */
const claim = Effect.fn("user.claim")(
	function* (memory: UserMemory, roomId: RoomId, key: MmKey) {
		// The card comes first. Its D1 call can wait, and an event may change the status meanwhile.
		const card = cardOf(memory, yield* profile(memory))
		yield* expireStaleClaim()
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (inRoom(current, roomId)) {
			return card
		}
		const status = yield* Effect.fromResult(transition(current.status, "claim"))
		// A stale entry in another Matchmaker's list must not claim a user who queued somewhere else since.
		if (current.queue === undefined || mmKey(current.queue) !== key) {
			return yield* new StatusConflict({ current: current.status, wanted: status })
		}
		yield* storage.setStatus({
			status,
			roomId,
			claimedAt: yield* Clock.currentTimeMillis,
			...keepQueue(current),
		})
		yield* pushStatus()
		return card
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: (error) => Predicate.isTagged(error, "D1Failed") }),
			Effect.catchTags({ D1Failed: Effect.die, StorageFailed: Effect.die }),
		),
)

/**
 * `unclaim(roomId)`: `in_match` in that room back to `queued`, for a Matchmaker whose pairing failed after this claim.
 * Only before `notifyMatch`: a user who knows their opponent is in a real match. A repeat, or another room, does nothing.
 */
const unclaim = Effect.fn("user.unclaim")(
	function* (roomId: RoomId) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (!inRoom(current, roomId) || current.opponent !== undefined) {
			return
		}
		const status = yield* Effect.fromResult(transition(current.status, "unclaim"))
		yield* storage.setStatus({ status, ...keepQueue(current) })
		yield* pushStatus()
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				// `inRoom` just said `in_match`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/**
 * `notifyMatch(roomId, opponent)`: saves the opponent and tells every tab, once the user is in that match. Anything else
 * is a late call and does nothing. A tab that opens later is told from the saved match.
 */
const notifyMatch = Effect.fn("user.notifyMatch")(
	function* (roomId: RoomId, opponent: PlayerCard) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (inRoom(current, roomId)) {
			yield* storage.setStatus({ status: current.status, roomId, opponent })
			yield* broadcast(ServerMsg.cases["match:found"].make({ roomId, opponent }))
		}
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

const errorReply = (tag: string, message: string) => ServerMsg.cases.error.make({ tag, message })

/** A message that decodes but that no handler takes yet: the sender hears so, and nothing changes. */
const UNHANDLED_REPLY = ServerMsg.cases.error.make({
	tag: "Unhandled",
	message: "The lobby does not handle this message",
})

/** The sender hears why the event was refused, and nothing changes. */
const refuse = (socket: Socket, error: StatusConflict) =>
	Sockets.use((sockets) =>
		sockets.send(
			socket,
			errorReply("StatusConflict", `That is not possible while you are ${error.current}`),
		),
	)

/**
 * The Matchmaker did not answer the `join`. A user who is still `queued` on that same Matchmaker goes back to `idle`:
 * `true`. One who was claimed meanwhile is in a match, which `claim` and `notifyMatch` announce, and one who left and
 * joined another queue is not this join's to reset: `false`, and nothing changes.
 */
const backOut = Effect.fn("user.backOut")(
	function* (queue: MmParts) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (current.status !== "queued" || current.queue === undefined) {
			return false
		}
		if (mmKey(current.queue) !== mmKey(queue)) {
			return false
		}
		yield* storage.setStatus({
			status: yield* Effect.fromResult(transition(current.status, "leaveQueue")),
		})
		yield* pushStatus()
		return true
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				// The status was just `queued`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/**
 * `queue:join { mode, preset }`: `idle` or `invited` to `queued`, then the Matchmaker adds the user. `queued` is the
 * in-between state ("Write the in-between state before you call another object"): a second `queue:join` that arrives
 * while the call waits sees it and is refused. A Matchmaker that never answers fails the call with `RpcFailed`,
 * after the user is back to `idle`.
 * shortcut: the invites a user in `invited` holds are not declined yet. `declineInvite` comes with #44.
 */
const joinQueue = Effect.fn("user.joinQueue")(
	function* (queue: MmParts, memory: UserMemory) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		const status = yield* Effect.fromResult(transition(current.status, "joinQueue"))
		yield* storage.setStatus({ status, queue })
		const matchmakers = yield* MatchmakerNs
		// The retry wraps the call alone: a retry of the whole body would find `queued` and refuse itself.
		yield* matchmakers.join(mmKey(queue), memory.userId).pipe(retryRpc)
		yield* pushStatus()
	},
	(effect, queue) =>
		effect.pipe(
			Effect.catchTags({
				RpcFailed: (error) =>
					backOut(queue).pipe(
						Effect.flatMap((reset) => (reset ? Effect.fail(error) : Effect.void)),
					),
				StorageFailed: Effect.die,
			}),
		),
)

/**
 * Tells the Matchmaker the user left. A Matchmaker that does not answer is logged and left alone: the user is `idle`,
 * so a stale entry in the list fails its claim and is dropped.
 */
const dropFromQueue = Effect.fn("user.dropFromQueue")(
	function* (memory: UserMemory, queue: MmParts) {
		const matchmakers = yield* MatchmakerNs
		yield* matchmakers.leave(mmKey(queue), memory.userId)
	},
	(effect) =>
		effect.pipe(
			retryRpc,
			Effect.catchTag("RpcFailed", (error) => Effect.logWarning("queue:leave failed", error)),
		),
)

/** `queue:leave`: `queued` to `idle`, then the Matchmaker drops the user. A claim that came first leaves nothing to leave: `StatusConflict`. */
const leaveQueue = Effect.fn("user.leaveQueue")(
	function* (memory: UserMemory) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		const status = yield* Effect.fromResult(transition(current.status, "leaveQueue"))
		yield* storage.setStatus({ status })
		if (current.queue !== undefined) {
			yield* dropFromQueue(memory, current.queue)
		}
		yield* pushStatus()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const webSocketMessage = Effect.fn("user.webSocketMessage")(
	function* (memory: UserMemory, socket: Socket, data: string | ArrayBuffer) {
		const sockets = yield* Sockets
		// workerd hands over a text or a binary frame, and the schema parses the text.
		const text = Predicate.isString(data) ? data : new TextDecoder().decode(data)
		const msg = yield* decodeClientMsg(text)
		yield* expireStaleClaim()
		return yield* Match.value(msg).pipe(
			Match.tag("queue:join", ({ mode, preset }) => joinQueue({ mode, preset }, memory)),
			Match.tag("queue:leave", () => leaveQueue(memory)),
			// The `invite:*` handlers come with their issue and route from here.
			Match.orElse(() => sockets.send(socket, UNHANDLED_REPLY)),
		)
	},
	(effect, memory, socket) =>
		effect.pipe(
			Effect.catchTags({
				SchemaError: () => rejectBadMessage(memory, socket),
				StatusConflict: (error) => refuse(socket, error),
				RpcFailed: (error) =>
					Effect.logWarning("the lobby message failed", error).pipe(
						Effect.andThen(
							Sockets.use((sockets) =>
								sockets.send(
									socket,
									errorReply("RpcFailed", "The queue is unavailable. Try again"),
								),
							),
						),
					),
			}),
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
		Context.add(MatchmakerNs, yield* MatchmakerNs),
	)
	const memory: UserMemory = { ...options, badMessages: new WeakMap() }
	return {
		claim: (roomId: RoomId, key: MmKey) =>
			claim(memory, roomId, key).pipe(Effect.provideContext(services)),
		unclaim: (roomId: RoomId) => unclaim(roomId).pipe(Effect.provideContext(services)),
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

/** The User object's methods. `layerUser` builds them over UserStorage, Sockets, Profiles and MatchmakerNs. */
export class UserMethods extends Context.Service<
	UserMethods,
	Effect.Success<ReturnType<typeof make>>
>()("UserMethods") {}

export const layerUser = (options: Parameters<typeof make>[0]) =>
	Layer.effect(UserMethods, make(options))
