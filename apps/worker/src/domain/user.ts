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
	openInvite,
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

/**
 * The lobby socket's upgrade, forwarded by the Worker. Any number of tabs can connect. Each one is told the status
 * at once. The Worker addresses the object by the user id, so `x-user-id` has nothing left to say.
 */
const connect = Effect.fn("user.connect")(
	function* () {
		// The status the first message tells is the one after a stale claim expired.
		yield* currentStatus()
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
		if (inRoom(yield* currentStatus(), oldId)) {
			yield* storage.setStatus({ status: "in_match", roomId: newId })
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** `release(roomId)`: `in_match` in that room to `idle`, and every tab is told. A repeat, or another room, does nothing. */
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

/** A friendship of this user changed: every tab fetches the friend list again. Changes nothing, so a repeat only costs a fetch. */
const friendsChanged = Effect.fn("user.friendsChanged")(function* () {
	yield* broadcast(ServerMsg.cases["friends:changed"].make({}))
})

/**
 * `presence()`: "Friends and presence". Reads the stored status and the open sockets, and writes nothing: a stale claim
 * that has not expired yet still shows as `in_match`, and the alarm clears it.
 */
const presence = Effect.fn("user.presence")(
	function* () {
		const { status } = yield* (yield* UserStorage).status
		return presenceOf(status, (yield* (yield* Sockets).all).length > 0)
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
		const storage = yield* UserStorage
		// A user who has no queue spot (deleted, or back to idle) must not have a profile written into storage.
		const before = yield* currentStatus()
		if (!inRoom(before, roomId)) {
			yield* Effect.fromResult(transition(before.status, "claim"))
		}
		// The card comes next. Its D1 call can wait, and an event may change the status meanwhile.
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

/**
 * `unclaim(roomId)`: `in_match` in that room back to `queued`, for a Matchmaker whose pairing failed after this claim.
 * Only before `notifyMatch`: a user who knows their opponent is in a real match. A repeat, or another room, does nothing.
 */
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
		const current = yield* currentStatus()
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
 * after the user is back to `idle`. A user in `invited` declines every invite they hold with the reason `declined`, after
 * `queued` is written and before the Matchmaker is called: a decline that fails is logged, and that invite expires.
 */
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

/** The status that allows closing the account: `in_match` and `accepting` do not. Reads it after a stale claim expired. */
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

/** `checkClosable()`: `InMatch` for `in_match` and `accepting`. Changes nothing otherwise. */
const checkClosable = () => closable().pipe(Effect.asVoid)

/** An invite that closed already has nothing left to cancel. */
const cancelIfPending = Effect.fn("user.cancelIfPending")(
	function* (inviteId: InviteId) {
		yield* cancelSent(inviteId)
	},
	(effect) => effect.pipe(Effect.catchTag("InviteClosed", () => Effect.void)),
)

/**
 * `closeAccount()`: checks again, closes every socket first, so no tab can accept an invite or join a queue while the
 * calls below wait (the sessions are gone, so a tab cannot come back). Then it leaves the queue or closes the invites
 * the status holds, removes the alarm and empties the storage. A Matchmaker that does not answer fails with
 * `RpcFailed` and keeps the storage: a stale entry would claim later, and the claim would write the profile again.
 * A repeat finds `idle` and an empty object, and does nothing more.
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
		// workerd hands over a text or a binary frame, and the schema parses the text.
		const text = Predicate.isString(data) ? data : new TextDecoder().decode(data)
		const msg = yield* decodeClientMsg(text)
		return yield* Match.value(msg).pipe(
			Match.tag("queue:join", ({ mode, preset }) => joinQueue({ mode, preset }, memory)),
			Match.tag("queue:leave", () => leaveQueue(memory)),
			// "Rate limits": the send is counted for each user before anything else happens.
			Match.tag("invite:send", ({ setup }) =>
				InviteLimiter.use((limiter) => limiter.check(memory.userId)).pipe(
					Effect.andThen(sendInvite(setup)),
				),
			),
			Match.tag("invite:cancel", ({ inviteId }) => cancelSent(inviteId)),
			Match.tag("invite:accept", ({ inviteId }) => acceptReceived(memory, inviteId)),
			Match.tag("invite:decline", ({ inviteId }) => declineReceived(memory, inviteId)),
			// The room messages are the Room's: a lobby socket that sends one hears so.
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
				// The sender hears how the invite closed, as every tab of the user does.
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

/**
 * The User object's methods, over the services in the context. The Durable Object calls this in its constructor,
 * which hibernation runs again, so nothing here lives only in memory.
 */
const make = Effect.fn("user.make")(function* (options: { readonly userId: UserId }) {
	const services = Context.make(UserStorage, yield* UserStorage).pipe(
		Context.add(Sockets, yield* Sockets),
		Context.add(Profiles, yield* Profiles),
		Context.add(MatchmakerNs, yield* MatchmakerNs),
		Context.add(UserNs, yield* UserNs),
		Context.add(RoomNs, yield* RoomNs),
		Context.add(Alarm, yield* Alarm),
		Context.add(InviteLimiter, yield* InviteLimiter),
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
		openInvite: (inviteId: InviteId, opener: PlayerCard) =>
			openInvite(memory, inviteId, opener).pipe(Effect.provideContext(services)),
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
		/** The Durable Object's alarm: the invite deadlines and the stale claim. */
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

/** The User object's methods. `layerUser` builds them over UserStorage, Sockets, Profiles, MatchmakerNs, UserNs, RoomNs, Alarm, InviteLimiter and SecureRandom. */
export class UserMethods extends Context.Service<
	UserMethods,
	Effect.Success<ReturnType<typeof make>>
>()("UserMethods") {}

export const layerUser = (options: Parameters<typeof make>[0]) =>
	Layer.effect(UserMethods, make(options))
