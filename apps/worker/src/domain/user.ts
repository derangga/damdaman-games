import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type {
	InviteClosedReason,
	InviteId,
	InviteIn,
	PlayerCard,
	RoomId,
	UserId,
} from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Match, Option, Predicate, Schema, Semaphore } from "effect"
import { SecureRandom } from "effect/crypto"
import { Alarm } from "../services/alarm.ts"
import { MatchmakerNs } from "../services/matchmaker-ns.ts"
import { Friends } from "../services/friends.ts"
import { InviteLimiter } from "../services/rate-limit.ts"
import { cardOf, Profiles } from "../services/profiles.ts"
import type { Profile } from "../services/profiles.ts"
import { RoomNs } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { Sockets } from "../services/sockets.ts"
import type { Socket } from "../services/sockets.ts"
import { UserNs } from "../services/user-ns.ts"
import { UserStorage } from "../services/user-storage.ts"
import { mmKey } from "./matchmaker-key.ts"
import type { MmKey, MmParts } from "./matchmaker-key.ts"
import { BAD_MESSAGE_WINDOW_MS, CLOSE, MAX_BAD_MESSAGES } from "./room.ts"
import {
	acceptInvite,
	acceptReceived,
	alarm,
	cancelSent,
	closeInvite,
	declineInvite,
	declineReceived,
	declineTo,
	deliverInvite,
	sendInvite,
} from "./user-invites.ts"
import {
	broadcast,
	currentStatus,
	errorReply,
	inRoom,
	keepQueue,
	lobbyStatus,
	profile,
	pushStatus,
	rearm,
} from "./user-lobby.ts"
import type { UserMemory } from "./user-lobby.ts"
import { InMatch, presenceOf, StatusConflict, transition } from "./user-status.ts"

const connect = Effect.fn("user.connect")(
	function* () {
		// Expires a stale claim before the first status goes out.
		yield* currentStatus()
		const sockets = yield* Sockets
		const { response, socket } = yield* sockets.upgrade(Option.none())
		yield* sockets.send(socket, yield* lobbyStatus())
		const { status, roomId, opponent } = yield* (yield* UserStorage).status
		if (status === "in_match" && roomId !== undefined && opponent !== undefined) {
			yield* sockets.send(socket, ServerMsg.cases["match:found"].make({ roomId, opponent }))
		}
		return response
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const moveRoom = Effect.fn("user.moveRoom")(
	function* (oldId: RoomId, newId: RoomId) {
		const storage = yield* UserStorage
		if (inRoom(yield* currentStatus(), oldId)) {
			yield* storage.setStatus({ status: "in_match", roomId: newId })
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const release = Effect.fn("user.release")(
	function* (roomId: RoomId) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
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
				StatusConflict: (e) => Effect.die(e),
				StorageFailed: (e) => Effect.die(e),
			}),
		),
)

const setProfile = Effect.fn("user.setProfile")(
	function* (profile: Profile) {
		yield* (yield* UserStorage).setProfile(profile)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const friendsChanged = Effect.fn("user.friendsChanged")(function* () {
	yield* broadcast(ServerMsg.cases["friends:changed"].make({}))
})

/** Writes nothing, so a stale claim still shows as `in_match` until the alarm clears it. */
const presence = Effect.fn("user.presence")(
	function* () {
		const { status } = yield* (yield* UserStorage).status
		return presenceOf(status, (yield* (yield* Sockets).all).length > 0)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const claim = Effect.fn("user.claim")(
	function* (memory: UserMemory, roomId: RoomId, key: MmKey) {
		const storage = yield* UserStorage
		// A user who has no queue spot (deleted, or back to idle) must not have a profile written into storage.
		const before = yield* currentStatus()
		if (!inRoom(before, roomId)) {
			yield* Effect.fromResult(transition(before.status, "claim"))
		}
		// The D1 call can wait, so the status is read again after it.
		const card = cardOf(memory.userId, yield* profile(memory))
		const current = yield* currentStatus()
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
		// The alarm expires the claim if no `notifyMatch` follows.
		yield* rearm()
		yield* pushStatus()
		return card
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: (error) => Predicate.isTagged(error, "D1Failed") }),
			Effect.catchTags({ D1Failed: Effect.die, StorageFailed: Effect.die }),
		),
)

/** Only before `notifyMatch`: a user who knows their opponent is in a real match. */
const unclaim = Effect.fn("user.unclaim")(
	function* (roomId: RoomId) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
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
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

const notifyMatch = Effect.fn("user.notifyMatch")(
	function* (roomId: RoomId, opponent: PlayerCard) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		if (inRoom(current, roomId)) {
			yield* storage.setStatus({ status: current.status, roomId, opponent })
			yield* broadcast(ServerMsg.cases["match:found"].make({ roomId, opponent }))
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const BAD_MESSAGE_REPLY = ServerMsg.cases.error.make({
	tag: "ParseError",
	message: "Not a valid lobby message",
})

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

const UNHANDLED_REPLY = ServerMsg.cases.error.make({
	tag: "Unhandled",
	message: "The lobby does not handle this message",
})

const refuse = (socket: Socket, error: StatusConflict) =>
	Sockets.use((sockets) =>
		sockets.send(
			socket,
			errorReply("StatusConflict", `That is not possible while you are ${error.current}`),
		),
	)

const backOut = Effect.fn("user.backOut")(
	function* (queue: MmParts) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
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
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** `queued` is written before any call to another object, so a second `queue:join` meanwhile is refused. */
const joinQueue = Effect.fn("user.joinQueue")(
	function* (queue: MmParts, memory: UserMemory) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		const status = yield* Effect.fromResult(transition(current.status, "joinQueue"))
		yield* storage.setStatus({ status, queue })
		const invites = yield* storage.invitesIn
		yield* storage.setInvitesIn([])
		yield* Effect.forEach(invites, (invite) => declineTo(memory, invite, "declined"), {
			concurrency: "unbounded",
			discard: true,
		})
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

/** A failure is only logged: a stale entry in the list fails its claim and is dropped. */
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

const leaveQueue = Effect.fn("user.leaveQueue")(
	function* (memory: UserMemory) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		const status = yield* Effect.fromResult(transition(current.status, "leaveQueue"))
		yield* storage.setStatus({ status })
		if (current.queue !== undefined) {
			yield* dropFromQueue(memory, current.queue)
		}
		yield* pushStatus()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const closable = Effect.fn("user.closable")(
	function* () {
		const current = yield* currentStatus()
		if (current.status === "in_match" || current.status === "accepting") {
			return yield* new InMatch({ current: current.status })
		}
		return current
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const checkClosable = () => closable().pipe(Effect.asVoid)

const cancelIfPending = Effect.fn("user.cancelIfPending")(
	function* (inviteId: InviteId) {
		yield* cancelSent(inviteId)
	},
	(effect) => effect.pipe(Effect.catchTag("InviteClosed", () => Effect.void)),
)

/**
 * Sockets close first, so no tab can accept an invite or join a queue meanwhile. A failed `leave` keeps the storage,
 * because a stale queue entry would claim later and write the profile again.
 */
const closeAccount = Effect.fn("user.closeAccount")(
	function* (memory: UserMemory) {
		const storage = yield* UserStorage
		const current = yield* closable()
		const sockets = yield* Sockets
		yield* Effect.forEach(
			yield* sockets.all,
			(socket) => sockets.close(socket, 1000, "account closed"),
			{ discard: true },
		)
		if (current.status === "queued" && current.queue !== undefined) {
			const matchmakers = yield* MatchmakerNs
			yield* matchmakers.leave(mmKey(current.queue), memory.userId).pipe(retryRpc)
			// A claim can land while `leave` waits: a user it put in a match is not cleared.
			yield* closable()
		}
		if (current.status === "inviting" && current.inviteId !== undefined) {
			yield* cancelIfPending(current.inviteId)
		}
		if (current.status === "invited") {
			yield* Effect.forEach(
				yield* storage.invitesIn,
				(invite) => declineTo(memory, invite, "declined"),
				{ concurrency: "unbounded", discard: true },
			)
		}
		yield* (yield* Alarm).set(Option.none())
		yield* storage.clear
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const webSocketMessage = Effect.fn("user.webSocketMessage")(
	function* (memory: UserMemory, socket: Socket, data: string | ArrayBuffer) {
		const sockets = yield* Sockets
		const text = Predicate.isString(data) ? data : new TextDecoder().decode(data)
		const msg = yield* decodeClientMsg(text)
		return yield* Match.value(msg).pipe(
			Match.tag("queue:join", ({ mode, preset }) => joinQueue({ mode, preset }, memory)),
			Match.tag("queue:leave", () => leaveQueue(memory)),
			Match.tag("invite:send", ({ to, setup }) => sendInvite(memory, to, setup)),
			Match.tag("invite:cancel", ({ inviteId }) => cancelSent(inviteId)),
			Match.tag("invite:accept", ({ inviteId }) => acceptReceived(memory, inviteId)),
			Match.tag("invite:decline", ({ inviteId }) => declineReceived(memory, inviteId)),
			Match.orElse(() => sockets.send(socket, UNHANDLED_REPLY)),
		)
	},
	(effect, memory, socket) =>
		effect.pipe(
			Effect.catchTags({
				SchemaError: () => rejectBadMessage(memory, socket),
				// A setup that does not fit its mode is as bad as one that does not decode.
				BadSetup: () => rejectBadMessage(memory, socket),
				StatusConflict: (error) => refuse(socket, error),
				NotFriends: () =>
					Sockets.use((sockets) =>
						sockets.send(
							socket,
							errorReply("NotFriends", "You can only invite a friend. Check your friends list."),
						),
					),
				RateLimited: () =>
					Sockets.use((sockets) =>
						sockets.send(
							socket,
							errorReply(
								"RateLimited",
								"You are sending invites too fast. Wait a minute, then try again.",
							),
						),
					),
				InviteClosed: (error) =>
					Sockets.use((sockets) =>
						sockets.send(
							socket,
							ServerMsg.cases["invite:closed"].make({
								inviteId: error.inviteId,
								reason: error.reason,
							}),
						),
					),
				RpcFailed: (error) =>
					Effect.logWarning("the lobby message failed", error).pipe(
						Effect.andThen(
							Sockets.use((sockets) =>
								sockets.send(
									socket,
									errorReply("RpcFailed", "Another part of the game did not answer"),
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

const make = Effect.fn("user.make")(function* (options: { readonly userId: UserId }) {
	const services = Context.make(UserStorage, yield* UserStorage).pipe(
		Context.add(Sockets, yield* Sockets),
		Context.add(Profiles, yield* Profiles),
		Context.add(MatchmakerNs, yield* MatchmakerNs),
		Context.add(UserNs, yield* UserNs),
		Context.add(RoomNs, yield* RoomNs),
		Context.add(Alarm, yield* Alarm),
		Context.add(InviteLimiter, yield* InviteLimiter),
		Context.add(Friends, yield* Friends),
		Context.add(SecureRandom.SecureRandom, yield* SecureRandom.SecureRandom),
	)
	const memory: UserMemory = {
		...options,
		badMessages: new WeakMap(),
		acceptLock: yield* Semaphore.make(1),
	}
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
		deliverInvite: (invite: InviteIn) =>
			deliverInvite(memory, invite).pipe(Effect.provideContext(services)),
		acceptInvite: (inviteId: InviteId, inviteeId: UserId) =>
			memory.acceptLock
				.withPermit(acceptInvite(memory, inviteId, inviteeId))
				.pipe(Effect.provideContext(services)),
		declineInvite: (inviteId: InviteId, inviteeId: UserId, reason: InviteClosedReason) =>
			declineInvite(inviteId, inviteeId, reason).pipe(Effect.provideContext(services)),
		closeInvite: (inviteId: InviteId, reason: InviteClosedReason) =>
			closeInvite(inviteId, reason).pipe(Effect.provideContext(services)),
		friendsChanged: () => friendsChanged().pipe(Effect.provideContext(services)),
		presence: () => presence().pipe(Effect.provideContext(services)),
		checkClosable: () => checkClosable().pipe(Effect.provideContext(services)),
		closeAccount: () => closeAccount(memory).pipe(Effect.provideContext(services)),
		alarm: () => alarm(memory).pipe(Effect.provideContext(services)),
		/** Not an RPC method: the invite handlers need the user's own card. */
		profile: profile(memory).pipe(Effect.provideContext(services)),
		fetch: connect().pipe(Effect.provideContext(services)),
		webSocketMessage: (socket: Socket, data: string | ArrayBuffer): Effect.Effect<void> =>
			webSocketMessage(memory, socket, data).pipe(Effect.provideContext(services)),
		webSocketClose: (_socket: Socket, _code: number, _reason: string, _wasClean: boolean) =>
			Effect.void,
	}
})

export class UserMethods extends Context.Service<
	UserMethods,
	Effect.Success<ReturnType<typeof make>>
>()("UserMethods") {}

export const layerUser = (options: Parameters<typeof make>[0]) =>
	Layer.effect(UserMethods, make(options))
