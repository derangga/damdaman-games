import { INVITE_ANSWER_MS, ServerMsg } from "@damdaman/protocol"
import type {
	InviteClosedReason,
	InviteId,
	InviteIn,
	MatchSetup,
	PlayerCard,
	RoomId,
	Seat,
	UserId,
} from "@damdaman/protocol"
import { Clock, Effect, Option, Predicate } from "effect"
import { Friends } from "../services/friends.ts"
import { cardOf, Profiles } from "../services/profiles.ts"
import { InviteLimiter } from "../services/rate-limit.ts"
import { RoomNs } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { UserStorage } from "../services/user-storage.ts"
import type { InviteOutRow, StoredStatus } from "../services/user-storage.ts"
import { NotFriends } from "./friends.ts"
import { newInviteId, newRoomId, randomSeat } from "./ids.ts"
import {
	Busy,
	checkSetup,
	ACCEPT_RETRY_MS,
	InviteClosed,
	InviteTaken,
	pruneIn,
	pruneOut,
	reasonOf,
	statusOf,
} from "./invite.ts"
import {
	broadcast,
	clearDeadline,
	currentStatus,
	expireStaleClaim,
	inRoom,
	ownCard,
	pushStatus,
	rearm,
	setDeadline,
} from "./user-lobby.ts"
import type { UserMemory } from "./user-lobby.ts"
import { transition } from "./user-status.ts"
import type { StatusEvent } from "./user-status.ts"

const findOut = (inviteId: InviteId) =>
	UserStorage.use((storage) => storage.invitesOut).pipe(
		Effect.map((rows) => rows.find((row) => row.inviteId === inviteId)),
	)

const findIn = (inviteId: InviteId) =>
	UserStorage.use((storage) => storage.invitesIn).pipe(
		Effect.map((rows) => rows.find((row) => row.inviteId === inviteId)),
	)

const updateOut = Effect.fn("user.updateOut")(function* (
	inviteId: InviteId,
	change: (row: InviteOutRow) => InviteOutRow,
) {
	const storage = yield* UserStorage
	const now = yield* Clock.currentTimeMillis
	const rows = yield* storage.invitesOut
	yield* storage.setInvitesOut(
		pruneOut(
			now,
			rows.map((row) => (row.inviteId === inviteId ? change(row) : row)),
		),
	)
})

/** The first outcome to get here wins. The row is written first, because it is what the outcomes race on. */
const closeOut = Effect.fn("user.closeOut")(
	function* (inviteId: InviteId, reason: InviteClosedReason) {
		const storage = yield* UserStorage
		const row = yield* findOut(inviteId)
		if (row === undefined || row.status !== "pending") {
			return Option.none<InviteOutRow>()
		}
		yield* updateOut(inviteId, (found) => ({ ...found, status: statusOf(reason), reason }))
		yield* clearDeadline(inviteId)
		const current = yield* storage.status
		if (current.status === "inviting" && current.inviteId === inviteId) {
			yield* storage.setStatus({
				status: yield* Effect.fromResult(transition(current.status, "inviteClosed")),
			})
		}
		yield* broadcast(ServerMsg.cases["invite:closed"].make({ inviteId, reason }))
		yield* pushStatus()
		return Option.some(row)
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** Best effort: if it fails, B's copy gets `InviteClosed` on accept. */
const notifyInvitee = (invitee: UserId, inviteId: InviteId, reason: InviteClosedReason) =>
	UserNs.use((users) => users.closeInvite(invitee, inviteId, reason)).pipe(
		retryRpc,
		Effect.catchTag("RpcFailed", (error) => Effect.logWarning("closeInvite failed", error)),
	)

const expireInvite = Effect.fn("user.expireInvite")(function* (inviteId: InviteId) {
	const closed = yield* closeOut(inviteId, "expired")
	if (Option.isSome(closed)) {
		yield* notifyInvitee(closed.value.to.userId, inviteId, "expired")
	}
})

/** An invite past `expiresAt` expires here even before the alarm fires, so a late answer always loses. */
const pendingRow = Effect.fn("user.pendingRow")(function* (inviteId: InviteId) {
	const row = yield* findOut(inviteId)
	if (row === undefined) {
		return yield* new InviteClosed({ inviteId, reason: "expired" })
	}
	if (row.status === "accepted") {
		return yield* new InviteTaken({ inviteId })
	}
	if (row.status !== "pending") {
		return yield* new InviteClosed({ inviteId, reason: reasonOf(row) })
	}
	if (row.expiresAt <= (yield* Clock.currentTimeMillis)) {
		yield* expireInvite(inviteId)
		return yield* new InviteClosed({ inviteId, reason: "expired" })
	}
	return row
})

const friendCard = Effect.fn("user.friendCard")(
	function* (memory: UserMemory, to: UserId) {
		const friends = yield* Friends
		if (!(yield* friends.areFriends(memory.userId, to))) {
			return yield* new NotFriends()
		}
		return cardOf(to, yield* Profiles.use((profiles) => profiles.load(to)))
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: (error) => Predicate.isTagged(error, "D1Failed") }),
			Effect.catchTag("D1Failed", Effect.die),
		),
)

/** A delivery that fails still tells the friend, in case the call arrived and only its answer was lost. */
const deliver = Effect.fn("user.deliver")(
	function* (to: UserId, invite: InviteIn) {
		const users = yield* UserNs
		yield* users.deliverInvite(to, invite).pipe(retryRpc)
	},
	(effect, _to, invite) =>
		effect.pipe(
			Effect.catchTags({
				Busy: () => closeOut(invite.inviteId, "busy"),
				RpcFailed: () => expireInvite(invite.inviteId),
			}),
		),
)

/** The cards load first: D1 calls can wait, and an event may change the status meanwhile. */
export const sendInvite = Effect.fn("user.sendInvite")(
	function* (memory: UserMemory, to: UserId, setup: MatchSetup) {
		yield* checkSetup(setup)
		yield* InviteLimiter.use((limiter) => limiter.check(memory.userId))
		const me = yield* ownCard(memory)
		const friend = yield* friendCard(memory, to)
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		const status = yield* Effect.fromResult(transition(current.status, "createInvite"))
		const inviteId = yield* newInviteId.pipe(Effect.orDie)
		const now = yield* Clock.currentTimeMillis
		const expiresAt = now + INVITE_ANSWER_MS
		// The deadline first: an invite that a crash left half written still expires.
		yield* setDeadline(inviteId, expiresAt)
		const rows = yield* storage.invitesOut
		yield* storage.setInvitesOut(
			pruneOut(now, [...rows, { inviteId, to: friend, setup, expiresAt, status: "pending" }]),
		)
		yield* storage.setStatus({ status, inviteId })
		yield* deliver(to, { inviteId, from: me, setup, expiresAt })
		yield* pushStatus()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** A cancel after the accept does nothing: `match:found` has told the inviter already. */
export const cancelSent = Effect.fn("user.cancelSent")(
	function* (inviteId: InviteId) {
		yield* currentStatus()
		const row = yield* pendingRow(inviteId)
		yield* closeOut(inviteId, "cancelled")
		yield* notifyInvitee(row.to.userId, inviteId, "cancelled")
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				InviteTaken: () => Effect.void,
				StorageFailed: Effect.die,
			}),
		),
)

export const deliverInvite = Effect.fn("user.deliverInvite")(
	function* (_memory: UserMemory, invite: InviteIn) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		const held = yield* storage.invitesIn
		if (held.some((one) => one.inviteId === invite.inviteId)) {
			return
		}
		const status = yield* Effect.fromResult(transition(current.status, "receiveInvite"))
		yield* storage.setInvitesIn(pruneIn(yield* Clock.currentTimeMillis, [...held, invite]))
		yield* storage.setStatus({ status })
		yield* broadcast(ServerMsg.cases["invite:received"].make(invite))
		yield* pushStatus()
	},
	(effect, memory) =>
		effect.pipe(
			Effect.catchTags({
				StatusConflict: () => new Busy({ userId: memory.userId }),
				StorageFailed: Effect.die,
			}),
		),
)

/** A Room that was created but whose answer was lost lingers until its start deadline ends it. */
const startRoom = Effect.fn("user.startInviteRoom")(
	function* (
		_inviteId: InviteId,
		roomId: RoomId,
		roomSetup: MatchSetup,
		seats: { readonly A: UserId; readonly B: UserId },
		firstSeat: Seat,
	) {
		const rooms = yield* RoomNs
		yield* rooms.init(roomId, roomSetup, seats, firstSeat).pipe(retryRpc)
	},
	(effect, inviteId) =>
		effect.pipe(Effect.catchTag("RpcFailed", (error) => undoAccept(inviteId, error.message))),
)

const commitAccepted = Effect.fn("user.commitAccepted")(
	function* (roomId: RoomId, opponent: PlayerCard) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		// A replay that raced the first call may have committed already.
		if (inRoom(current, roomId)) {
			return
		}
		yield* storage.setStatus({
			status: yield* Effect.fromResult(transition(current.status, "inviteAccepted")),
			roomId,
			opponent,
		})
		yield* broadcast(ServerMsg.cases["match:found"].make({ roomId, opponent }))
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

/** Answers a repeated accept. A late retry must never put B into a finished room. */
const replayAccepted = Effect.fn("user.replayAccepted")(function* (
	memory: UserMemory,
	row: InviteOutRow,
	current: StoredStatus,
	inviteeId: UserId,
	me: PlayerCard,
) {
	const { inviteId, to: invitee, match } = row
	if (match === undefined || invitee.userId !== inviteeId) {
		return yield* new InviteClosed({ inviteId, reason: "expired" })
	}
	const { roomId, firstSeat } = match
	if (inRoom(current, roomId)) {
		return { roomId, opponent: me }
	}
	if (current.status === "inviting" && current.inviteId === inviteId) {
		yield* startRoom(inviteId, roomId, row.setup, { A: memory.userId, B: inviteeId }, firstSeat)
		yield* commitAccepted(roomId, invitee)
		return { roomId, opponent: me }
	}
	return yield* new InviteClosed({ inviteId, reason: "expired" })
})

/** The row is written accepted before `Room.init`, so a cancel, expiry or second accept meanwhile loses. */
export const acceptInvite = Effect.fn("user.acceptInvite")(
	function* (memory: UserMemory, inviteId: InviteId, inviteeId: UserId) {
		const me = yield* ownCard(memory)
		const current = yield* currentStatus()
		const found = yield* findOut(inviteId)
		if (found?.status === "accepted") {
			return yield* replayAccepted(memory, found, current, inviteeId, me)
		}
		const row = yield* pendingRow(inviteId)
		if (
			row.to.userId !== inviteeId ||
			current.status !== "inviting" ||
			current.inviteId !== inviteId
		) {
			return yield* new InviteClosed({ inviteId, reason: "expired" })
		}
		const invitee = row.to
		const roomId = yield* newRoomId.pipe(Effect.orDie)
		// Drawn once, before any retry: a repeated `init` must carry the same arguments.
		const firstSeat = yield* randomSeat.pipe(Effect.orDie)
		yield* updateOut(inviteId, (one) => ({
			...one,
			status: "accepted",
			match: { roomId, firstSeat },
		}))
		yield* clearDeadline(inviteId)
		yield* startRoom(inviteId, roomId, row.setup, { A: memory.userId, B: inviteeId }, firstSeat)
		yield* commitAccepted(roomId, invitee)
		return { roomId, opponent: me }
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				// An accepted row was handled above.
				InviteTaken: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

const undoAccept = Effect.fn("user.undoAccept")(
	function* (inviteId: InviteId, cause: string) {
		const storage = yield* UserStorage
		yield* Effect.logError("Room.init failed for an invite, the invite is cancelled", cause)
		yield* updateOut(inviteId, ({ match: _match, ...one }) => ({
			...one,
			status: "cancelled",
			reason: "cancelled",
		}))
		const current = yield* storage.status
		if (current.status === "inviting" && current.inviteId === inviteId) {
			yield* storage.setStatus({
				status: yield* Effect.fromResult(transition(current.status, "inviteClosed")),
			})
		}
		yield* broadcast(ServerMsg.cases["invite:closed"].make({ inviteId, reason: "cancelled" }))
		yield* pushStatus()
		return yield* new InviteClosed({ inviteId, reason: "cancelled" })
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

export const declineInvite = Effect.fn("user.declineInvite")(
	function* (inviteId: InviteId, invitee: UserId, reason: InviteClosedReason) {
		yield* currentStatus()
		const row = yield* findOut(inviteId)
		if (row?.status === "pending" && row.to.userId === invitee) {
			yield* closeOut(inviteId, reason)
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

const settleEvent = (leaves: boolean, othersKept: boolean): StatusEvent => {
	if (!leaves) {
		return "declineInvites"
	}
	if (othersKept) {
		return "inviteGoneKeep"
	}
	return "inviteGone"
}

/** The one place that settles B's status after it drops an invite. */
const dropHeld = Effect.fn("user.dropHeld")(
	function* (inviteId: InviteId, closed: Option.Option<InviteClosedReason>) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		const rows = yield* storage.invitesIn
		const held = rows.some((row) => row.inviteId === inviteId)
		const kept = pruneIn(
			yield* Clock.currentTimeMillis,
			rows.filter((row) => row.inviteId !== inviteId),
		)
		yield* storage.setInvitesIn(kept)
		const leaves = current.status === "accepting" && current.inviteId === inviteId
		const settles = current.status === "invited" && kept.length === 0
		if (leaves || settles) {
			const event = settleEvent(leaves, kept.length > 0)
			yield* storage.setStatus({
				status: yield* Effect.fromResult(transition(current.status, event)),
			})
			yield* rearm()
		}
		if (held && Option.isSome(closed)) {
			yield* broadcast(ServerMsg.cases["invite:closed"].make({ inviteId, reason: closed.value }))
		}
		if (held || leaves || settles) {
			yield* pushStatus()
		}
		return held
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** A closes an invite before calling this, so an `accepting` B leaves too: A would answer `InviteClosed`. */
export const closeInvite = Effect.fn("user.closeInvite")(
	function* (inviteId: InviteId, reason: InviteClosedReason) {
		yield* currentStatus()
		yield* dropHeld(inviteId, Option.some(reason))
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** Best effort: if it fails, the invite expires on its own. */
export const declineTo = (memory: UserMemory, invite: InviteIn, reason: InviteClosedReason) =>
	UserNs.use((users) =>
		users.declineInvite(invite.from.userId, invite.inviteId, memory.userId, reason),
	).pipe(
		retryRpc,
		Effect.catchTag("RpcFailed", (error) => Effect.logWarning("declineInvite failed", error)),
	)

const leaveAccepting = Effect.fn("user.leaveAccepting")(function* (
	inviteId: InviteId,
	reason: InviteClosedReason,
) {
	const current = yield* currentStatus()
	if (current.status === "accepting" && current.inviteId === inviteId) {
		yield* dropHeld(inviteId, Option.some(reason))
	}
})

const askLater = Effect.fn("user.askLater")(
	function* (inviteId: InviteId) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (current.status === "accepting" && current.inviteId === inviteId) {
			const retryAt = (yield* Clock.currentTimeMillis) + ACCEPT_RETRY_MS
			yield* storage.setStatus({ ...current, retryAt })
			yield* rearm()
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** Only a B still `accepting` this invite acts, so two asks that both get the answer finish once. */
const finishAccept = Effect.fn("user.finishAccept")(
	function* (memory: UserMemory, inviteId: InviteId, roomId: RoomId, opponent: PlayerCard) {
		const storage = yield* UserStorage
		const current = yield* storage.status
		if (current.status !== "accepting" || current.inviteId !== inviteId) {
			return
		}
		yield* storage.setStatus({
			status: yield* Effect.fromResult(transition(current.status, "inviterConfirms")),
			roomId,
			opponent,
		})
		const others = (yield* storage.invitesIn).filter((row) => row.inviteId !== inviteId)
		yield* storage.setInvitesIn([])
		yield* rearm()
		// B's tabs hear first: the declines wait on other users' retries.
		yield* broadcast(ServerMsg.cases["match:found"].make({ roomId, opponent }))
		yield* pushStatus()
		yield* Effect.forEach(others, (row) => declineTo(memory, row, "accepted_elsewhere"), {
			concurrency: "unbounded",
			discard: true,
		})
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** A failed call leaves B `accepting`: A may have committed and lost the answer. */
const confirmAccept = Effect.fn("user.confirmAccept")(
	function* (memory: UserMemory, inviteId: InviteId, inviter: UserId) {
		const users = yield* UserNs
		const { roomId, opponent } = yield* users
			.acceptInvite(inviter, inviteId, memory.userId)
			.pipe(retryRpc)
		yield* finishAccept(memory, inviteId, roomId, opponent)
	},
	(effect, _memory, inviteId) =>
		effect.pipe(
			Effect.catchTags({
				InviteClosed: (error) => leaveAccepting(inviteId, error.reason),
				RpcFailed: (error) => askLater(inviteId).pipe(Effect.andThen(Effect.fail(error))),
			}),
		),
)

/** `accepting` is saved before the call to A, so nothing else is accepted meanwhile and the alarm can ask again. */
export const acceptReceived = Effect.fn("user.acceptReceived")(
	function* (memory: UserMemory, inviteId: InviteId) {
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		const held = yield* findIn(inviteId)
		if (held === undefined) {
			return yield* new InviteClosed({ inviteId, reason: "expired" })
		}
		const status = yield* Effect.fromResult(transition(current.status, "acceptInvite"))
		const inviter = held.from.userId
		yield* storage.setStatus({
			status,
			inviteId,
			inviter,
			retryAt: (yield* Clock.currentTimeMillis) + ACCEPT_RETRY_MS,
		})
		yield* rearm()
		yield* confirmAccept(memory, inviteId, inviter)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

export const declineReceived = Effect.fn("user.declineReceived")(
	function* (memory: UserMemory, inviteId: InviteId) {
		const current = yield* currentStatus()
		const held = yield* findIn(inviteId)
		if (held === undefined) {
			return yield* new InviteClosed({ inviteId, reason: "expired" })
		}
		if (current.status === "accepting" && current.inviteId === inviteId) {
			// The table has no decline arrow out of `accepting`, so this is `StatusConflict`.
			yield* Effect.fromResult(transition(current.status, "declineInvites"))
		}
		yield* dropHeld(inviteId, Option.none())
		yield* declineTo(memory, held, "declined")
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

export const alarm = Effect.fn("user.alarm")(
	function* (memory: UserMemory) {
		const storage = yield* UserStorage
		const now = yield* Clock.currentTimeMillis
		// The row decides, not the deadline that fired, because a crash may have left a stale deadline.
		yield* Effect.forEach(
			(yield* storage.invitesOut).filter((row) => row.status === "pending"),
			(row) =>
				row.expiresAt <= now
					? expireInvite(row.inviteId)
					: setDeadline(row.inviteId, row.expiresAt),
		)
		// What is still due belongs to an invite that closed or is unknown.
		yield* Effect.forEach(
			(yield* storage.deadlines).filter((deadline) => deadline.at <= now),
			(deadline) => clearDeadline(deadline.inviteId),
		)
		yield* expireStaleClaim()
		const { status, inviteId, inviter, retryAt } = yield* storage.status
		if (
			status === "accepting" &&
			inviteId !== undefined &&
			inviter !== undefined &&
			(retryAt ?? now) <= now
		) {
			yield* confirmAccept(memory, inviteId, inviter)
		}
		yield* rearm()
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				// `confirmAccept` rescheduled the retry: the next alarm asks again.
				RpcFailed: (error) => Effect.logWarning("the accept retry failed", error),
				StorageFailed: Effect.die,
			}),
		),
)
