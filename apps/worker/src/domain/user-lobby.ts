import { ServerMsg } from "@damdaman/protocol"
import type { InviteId, RoomId, UserId } from "@damdaman/protocol"
import { Clock, Effect, Option, Predicate } from "effect"
import type { Semaphore } from "effect"
import { Alarm } from "../services/alarm.ts"
import { cardOf, Profiles } from "../services/profiles.ts"
import { Sockets } from "../services/sockets.ts"
import { UserStorage } from "../services/user-storage.ts"
import type { StoredStatus } from "../services/user-storage.ts"
import { clientStatus, transition } from "./user-status.ts"

/** What one User instance keeps in memory. Hibernation drops it, and the constructor builds it again. */
export type UserMemory = {
	readonly userId: UserId
	/** Times of the recent bad messages of a socket. Waking from hibernation resets the count. */
	readonly badMessages: WeakMap<object, Array<number>>
	/** One `acceptInvite` at a time, so a repeat waits for the first call to finish and then sees how it ended. */
	readonly acceptLock: Semaphore.Semaphore
}

/** Does the user hold this match? `moveRoom` and `release` name a room, and a user in another room is not theirs to change. */
export const inRoom = (current: StoredStatus, roomId: RoomId) =>
	current.status === "in_match" && current.roomId === roomId

/** The `queue` of a status, for a write that keeps it. */
export const keepQueue = (current: StoredStatus) =>
	current.queue === undefined ? {} : { queue: current.queue }

/** `lobby:status` as the user's storage says now. `accepting` shows as `invited`. */
export const lobbyStatus = Effect.fn("user.lobbyStatus")(function* () {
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
export const broadcast = Effect.fn("user.broadcast")(function* (msg: ServerMsg) {
	const sockets = yield* Sockets
	yield* Effect.forEach(yield* sockets.all, (socket) => sockets.send(socket, msg))
})

export const pushStatus = Effect.fn("user.pushStatus")(function* () {
	yield* broadcast(yield* lobbyStatus())
})

/** A claim that no `notifyMatch` follows is stale after this long. The Room's own start deadline takes over from `notifyMatch`. */
export const CLAIM_TTL_MS = 30_000

/**
 * A user who is `in_match` with no saved opponent, 30 seconds after the claim, holds a room that never started: the
 * claim's answer was lost, an `unclaim` or `release` failed, or the Matchmaker went away before `notifyMatch`. The
 * user goes to `idle` and every tab is told. The User alarm fires it at the deadline (`rearm`), and `currentStatus`
 * checks it too, so an event that arrives before a late alarm sees the same status.
 */
export const expireStaleClaim = Effect.fn("user.expireStaleClaim")(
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
		if (now - current.claimedAt < CLAIM_TTL_MS) {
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
 * The status a handler decides on: the stored one, after a stale claim has expired. Every handler and every RPC
 * method that branches on the status reads it here, so no entry point can forget the expiry.
 */
export const currentStatus = Effect.fn("user.currentStatus")(function* () {
	yield* expireStaleClaim()
	return yield* (yield* UserStorage).status
})

/** The stored profile. A user who has none (the sign-in call failed) loads it from D1 once and keeps it. */
export const profile = Effect.fn("user.profile")(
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
 * The user's own card. A handler loads it before it reads the status: the D1 call can wait, and an event may change
 * the status meanwhile. A D1 failure is retried once, then dies.
 */
export const ownCard = Effect.fn("user.ownCard")(
	function* (memory: UserMemory) {
		return cardOf(memory.userId, yield* profile(memory))
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: (error) => Predicate.isTagged(error, "D1Failed") }),
			Effect.catchTag("D1Failed", Effect.die),
		),
)

/**
 * Sets the alarm to the earliest deadline, or removes it. The deadlines are the invites' expiry times, and two that are
 * not stored apart from the status: the stale claim (`claimedAt` and 30 seconds while the user is `in_match` with no
 * opponent) and the accept retry (`retryAt` while the user is `accepting`). Call it after every write that changes any. A spare alarm is harmless, because the alarm checks each deadline
 * against the saved state.
 */
export const rearm = Effect.fn("user.rearm")(
	function* () {
		const storage = yield* UserStorage
		const current = yield* storage.status
		const claim =
			current.status === "in_match" &&
			current.opponent === undefined &&
			current.claimedAt !== undefined
				? [current.claimedAt + CLAIM_TTL_MS]
				: []
		const retry =
			current.status === "accepting" && current.retryAt !== undefined ? [current.retryAt] : []
		const times = [...(yield* storage.deadlines).map((deadline) => deadline.at), ...claim, ...retry]
		yield* (yield* Alarm).set(times.length === 0 ? Option.none() : Option.some(Math.min(...times)))
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** The invite expires at `at`. It replaces the deadline the invite had. */
export const setDeadline = Effect.fn("user.setDeadline")(
	function* (inviteId: InviteId, at: number) {
		const storage = yield* UserStorage
		const others = (yield* storage.deadlines).filter((deadline) => deadline.inviteId !== inviteId)
		yield* storage.setDeadlines([...others, { inviteId, at }])
		yield* rearm()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

export const clearDeadline = Effect.fn("user.clearDeadline")(
	function* (inviteId: InviteId) {
		const storage = yield* UserStorage
		const rest = (yield* storage.deadlines).filter((deadline) => deadline.inviteId !== inviteId)
		yield* storage.setDeadlines(rest)
		yield* rearm()
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

export const errorReply = (tag: string, message: string) =>
	ServerMsg.cases.error.make({ tag, message })
