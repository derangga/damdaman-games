import { ServerMsg } from "@damdaman/protocol"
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
import { Clock, Effect, Option } from "effect"
import { RoomNs } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { UserStorage } from "../services/user-storage.ts"
import type { InviteOutRow, StoredStatus } from "../services/user-storage.ts"
import { newInviteId, newRoomId, randomSeat } from "./ids.ts"
import {
	Busy,
	checkSetup,
	ACCEPT_RETRY_MS,
	INVITE_ANSWER_MS,
	INVITE_OPEN_MS,
	InvalidTarget,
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

/** Rewrites one row of `invitesOut`. The write also drops the closed rows that are an hour old. */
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

/**
 * Closes the invite if it is still pending, and tells A's tabs. The first outcome to get here wins: `None` says the
 * invite had closed already and nothing changed. The row is written first, because it is what the outcomes race on.
 * A leaves `inviting` only when it was waiting on this invite. Returns the row as it was, so the caller can reach
 * the invitee.
 */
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
				// `current.status` was just `inviting`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** Tells the invitee's object that A closed the invite. A failure is logged: B's copy then fails on accept with `InviteClosed`. */
const notifyInvitee = (invitee: UserId, inviteId: InviteId, reason: InviteClosedReason) =>
	UserNs.use((users) => users.closeInvite(invitee, inviteId, reason)).pipe(
		retryRpc,
		Effect.catchTag("RpcFailed", (error) => Effect.logWarning("closeInvite failed", error)),
	)

/** Expires the invite if it is still pending, and tells the invitee. The alarm and a failed delivery both end here. */
const expireInvite = Effect.fn("user.expireInvite")(function* (inviteId: InviteId) {
	const closed = yield* closeOut(inviteId, "expired")
	if (Option.isSome(closed) && closed.value.to !== null) {
		yield* notifyInvitee(closed.value.to.userId, inviteId, "expired")
	}
})

/**
 * The invite if it is open. `InviteClosed` with the reason it closed with, or `expired` for one the object does not
 * know. `InviteTaken` for an accepted one: it has no close reason, and nobody else may take it. An invite whose
 * `expiresAt` has passed expires here even if the alarm has not fired yet, so an answer that arrives after the
 * deadline always loses.
 */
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

/** `invite:send { setup }`: `idle` to `inviting`, with one invite that has no invitee yet and expires in 10 minutes. */
export const sendInvite = Effect.fn("user.sendInvite")(
	function* (setup: MatchSetup) {
		yield* checkSetup(setup)
		const storage = yield* UserStorage
		const current = yield* currentStatus()
		const status = yield* Effect.fromResult(transition(current.status, "createInvite"))
		const inviteId = yield* newInviteId.pipe(Effect.orDie)
		const now = yield* Clock.currentTimeMillis
		const expiresAt = now + INVITE_OPEN_MS
		// The deadline first: an invite that a crash left half written still expires.
		yield* setDeadline(inviteId, expiresAt)
		const rows = yield* storage.invitesOut
		yield* storage.setInvitesOut(
			pruneOut(now, [...rows, { inviteId, to: null, setup, expiresAt, status: "pending" }]),
		)
		yield* storage.setStatus({ status, inviteId })
		yield* pushStatus()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/**
 * `invite:cancel { inviteId }`: the inviter closes a pending invite and goes `idle`. The invitee, if there is one, is
 * told. An invite that was accepted is not pending: the cancel does nothing and sends nothing, because `match:found`
 * has told the inviter already.
 */
export const cancelSent = Effect.fn("user.cancelSent")(
	function* (inviteId: InviteId) {
		yield* currentStatus()
		const row = yield* pendingRow(inviteId)
		yield* closeOut(inviteId, "cancelled")
		if (row.to !== null) {
			yield* notifyInvitee(row.to.userId, inviteId, "cancelled")
		}
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				InviteTaken: () => Effect.void,
				StorageFailed: Effect.die,
			}),
		),
)

/** The opener becomes the invitee, and the invite gets 60 seconds from now. */
const bindInvitee = Effect.fn("user.bindInvitee")(function* (
	row: InviteOutRow,
	opener: PlayerCard,
) {
	const expiresAt = (yield* Clock.currentTimeMillis) + INVITE_ANSWER_MS
	const bound: InviteOutRow = { ...row, to: opener, expiresAt }
	// The deadline first, as `sendInvite` does: a crash between the two writes must not leave the old deadline.
	yield* setDeadline(row.inviteId, expiresAt)
	yield* updateOut(row.inviteId, () => bound)
	return bound
})

/** The invite closes as `busy` because the opener could not take it. The answer is `InviteClosed`, with the reason the invite really has. */
const busyClose = Effect.fn("user.busyClose")(function* (inviteId: InviteId) {
	const closed = yield* closeOut(inviteId, "busy")
	const row = yield* findOut(inviteId)
	const reason = Option.isSome(closed) || row === undefined ? "busy" : reasonOf(row)
	return yield* new InviteClosed({ inviteId, reason })
})

/**
 * `openInvite(inviteId, opener)`: the first player to open the link becomes the invitee, and `deliverInvite` hands
 * them the invite. The same opener again (a reload) delivers again. A delivery that fails for good expires the invite.
 */
export const openInvite = Effect.fn("user.openInvite")(
	function* (memory: UserMemory, inviteId: InviteId, opener: PlayerCard) {
		// The card comes first. Its D1 call can wait, and an event may change the invite meanwhile.
		const me = yield* ownCard(memory)
		yield* currentStatus()
		const row = yield* pendingRow(inviteId)
		if (opener.userId === memory.userId) {
			return yield* new InvalidTarget({ userId: opener.userId })
		}
		if (row.to !== null && row.to.userId !== opener.userId) {
			return yield* new InviteTaken({ inviteId })
		}
		const open = row.to === null ? yield* bindInvitee(row, opener) : row
		const users = yield* UserNs
		yield* users
			.deliverInvite(opener.userId, {
				inviteId,
				from: me,
				setup: open.setup,
				expiresAt: open.expiresAt,
			})
			.pipe(retryRpc)
		yield* pushStatus()
	},
	(effect, _memory, inviteId) =>
		effect.pipe(
			Effect.catchTags({
				Busy: () => busyClose(inviteId),
				RpcFailed: (error) => expireInvite(inviteId).pipe(Effect.andThen(Effect.fail(error))),
			}),
			Effect.catchTag("StorageFailed", Effect.die),
		),
)

/** `deliverInvite(invite)`: B keeps the invite and goes `invited`. B refuses when it is not `idle` or `invited`, and answers a repeat with nothing. */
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

/**
 * `Room.init` for an accept that A has not confirmed yet (the first one, or the replay after a crash). When it fails for
 * good the invite is cancelled, A goes `idle` and the invitee is told. Failed answers do not prove the room does not
 * exist: a Room that was created and whose answer was lost lingers until the Room's start deadline (Phase 5) ends it.
 * A replay that finds A in the room never comes here.
 */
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

/** A's status once the room exists: `in_match` with the invitee as the opponent. A cancel or expiry that came first finds the row accepted and did nothing. */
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
				// A waits on this invite in `inviting`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/**
 * The invite is accepted already. Its invitee hears the room again while A is still in it. If A never confirmed (a
 * crash between the row and the room), the room is started again with the same arguments. Anyone else, and an
 * invitee who asks after A left the room, gets `InviteClosed`: a late retry must never put B into a finished room.
 * An accepted invite has no close reason, so these answers say `expired`: B only needs to hear that it is over.
 */
const replayAccepted = Effect.fn("user.replayAccepted")(function* (
	memory: UserMemory,
	row: InviteOutRow,
	current: StoredStatus,
	inviteeId: UserId,
	me: PlayerCard,
) {
	const { inviteId, to: invitee, match } = row
	if (invitee === null || match === undefined || invitee.userId !== inviteeId) {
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

/**
 * `acceptInvite(inviteId, invitee)`: the invitee accepts. The row is written accepted, with the room and the seat that
 * moves first, before anything else: that is what makes this outcome win, so a cancel, an expiry or a second accept
 * that arrives while `Room.init` waits finds the row closed and does nothing. Then the room starts, and only then A is
 * `in_match` with the invitee as the opponent, so a lobby socket never hears of a room that does not exist. A repeat
 * replays the answer (`replayAccepted`). An invite that is closed, was never opened by this invitee, or is not waited
 * on by A is `InviteClosed`.
 */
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
			row.to === null ||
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
				// `replayAccepted` and the check above handled an accepted row, so `pendingRow` cannot find one.
				InviteTaken: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** `Room.init` failed for good (see `startRoom`): the invite closes as `cancelled`, A is `idle` again, and the invitee is told. */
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
				// `current.status` was just `inviting`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** `declineInvite(inviteId, invitee, reason)`: closes the invite when it is pending and `invitee` is its invitee. Anything else does nothing. */
export const declineInvite = Effect.fn("user.declineInvite")(
	function* (inviteId: InviteId, invitee: UserId, reason: InviteClosedReason) {
		yield* currentStatus()
		const row = yield* findOut(inviteId)
		if (row?.status === "pending" && row.to?.userId === invitee) {
			yield* closeOut(inviteId, reason)
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** How B settles: leaving `accepting` keeps `invited` while another invite remains, otherwise B was `invited` with none. */
const settleEvent = (leaves: boolean, othersKept: boolean): StatusEvent => {
	if (!leaves) {
		return "declineInvites"
	}
	if (othersKept) {
		return "inviteGoneKeep"
	}
	return "inviteGone"
}

/**
 * B drops its copy of an invite and settles its status, which is the one place that does it. B goes `idle` when it
 * is `invited` and no invite remains. B that is `accepting` this invite leaves `accepting`: for `invited` while it holds
 * another invite, for `idle` when it holds none. Any other status is left alone. When B held the copy and `closed` has a
 * reason, B's tabs hear `invite:closed` first, then `lobby:status`. Returns whether B held the copy.
 */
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
				// `leaves` and `settles` name a status that has the arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** `closeInvite(inviteId, reason)`: B drops its copy and is told. A closes an invite before it calls this, so an `accepting` B leaves `accepting` too: A will answer `InviteClosed`. A repeat does nothing. */
export const closeInvite = Effect.fn("user.closeInvite")(
	function* (inviteId: InviteId, reason: InviteClosedReason) {
		yield* currentStatus()
		yield* dropHeld(inviteId, Option.some(reason))
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** Tells the inviter's object that B answered. A failure is logged: the invite then expires on its own. */
export const declineTo = (memory: UserMemory, invite: InviteIn, reason: InviteClosedReason) =>
	UserNs.use((users) =>
		users.declineInvite(invite.from.userId, invite.inviteId, memory.userId, reason),
	).pipe(
		retryRpc,
		Effect.catchTag("RpcFailed", (error) => Effect.logWarning("declineInvite failed", error)),
	)

/** A said `InviteClosed`: B drops the invite and leaves `accepting`, unless `closeInvite` took it out already. */
const leaveAccepting = Effect.fn("user.leaveAccepting")(function* (
	inviteId: InviteId,
	reason: InviteClosedReason,
) {
	const current = yield* currentStatus()
	if (current.status === "accepting" && current.inviteId === inviteId) {
		yield* dropHeld(inviteId, Option.some(reason))
	}
})

/** A has not answered: B stays `accepting`, and the alarm asks again after `ACCEPT_RETRY_MS`. */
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

/**
 * A answered with the room: B is `in_match` and every other invite it held is declined with `accepted_elsewhere`.
 * Only a B that is still `accepting` this invite does it, so two asks that both get the answer finish once.
 */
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
				// `current.status` was just `accepting`, and the table has that arrow.
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/**
 * Asks A, until A answers. `{ roomId, opponent }` makes B `in_match`. `InviteClosed` takes B out of `accepting`. A call
 * that fails for good leaves B `accepting`, with a new `retryAt`: A may have committed and lost the answer, and only
 * A's answer says which. `RpcFailed` is then the caller's to report.
 */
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

/**
 * `invite:accept { inviteId }`: `invited` to `accepting`, which is the in-between state ("Write the in-between state
 * before you call another object"): a `queue:join`, another accept or a new invite that arrives while the call to A
 * waits is refused. `inviter` and `retryAt` are saved with it, so the alarm can ask A again after a failed call or a
 * crash. B leaves `accepting` only on A's answer.
 */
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

/**
 * `invite:decline { inviteId }`: B drops the copy and goes `idle` when none remains, then tells A. B may decline another
 * invite while it is `accepting`, and keeps `accepting`. The invite it is accepting is refused.
 */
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

/**
 * The alarm: each invite deadline at or before now whose invite is still pending with that `expiresAt` expires. A stale
 * claim expires. A user who is `accepting` and whose `retryAt` has come asks A again. A deadline that the open step
 * replaced, or whose invite closed, does nothing, so a late or repeated alarm is harmless. Then the alarm is set to the
 * next deadline.
 */
export const alarm = Effect.fn("user.alarm")(
	function* (memory: UserMemory) {
		const storage = yield* UserStorage
		const now = yield* Clock.currentTimeMillis
		// The row decides, not the deadline that fired: a pending invite past its `expiresAt` expires, and one that
		// is not due gets its deadline written again, in case a crash left a stale one.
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
