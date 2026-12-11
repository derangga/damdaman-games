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

export type UserMemory = {
	readonly userId: UserId
	readonly badMessages: WeakMap<object, Array<number>>
	/** One `acceptInvite` at a time, so a repeat waits and then sees how the first one ended. */
	readonly acceptLock: Semaphore.Semaphore
}

export const inRoom = (current: StoredStatus, roomId: RoomId) =>
	current.status === "in_match" && current.roomId === roomId

export const keepQueue = (current: StoredStatus) =>
	current.queue === undefined ? {} : { queue: current.queue }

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

export const broadcast = Effect.fn("user.broadcast")(function* (msg: ServerMsg) {
	const sockets = yield* Sockets
	yield* Effect.forEach(yield* sockets.all, (socket) => sockets.send(socket, msg))
})

export const pushStatus = Effect.fn("user.pushStatus")(function* () {
	yield* broadcast(yield* lobbyStatus())
})

export const CLAIM_TTL_MS = 30_000

/** A claim with no `notifyMatch` after 30 s means the room never started. */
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
				StatusConflict: Effect.die,
				StorageFailed: Effect.die,
			}),
		),
)

/** Read the status through this, so no entry point forgets to expire a stale claim. */
export const currentStatus = Effect.fn("user.currentStatus")(function* () {
	yield* expireStaleClaim()
	return yield* (yield* UserStorage).status
})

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

/** Load this before reading the status: the D1 call can wait, and an event may change the status meanwhile. */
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

/** Call after every write that changes a deadline, including `claimedAt` and `retryAt` on the status. */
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
