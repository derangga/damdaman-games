import { presetRules } from "@damdaman/engine"
import type { MatchSetup, PlayerCard, RoomId, Seat, UserId } from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Option, Ref, Semaphore } from "effect"
import { SecureRandom } from "effect/crypto"
import { QueueStorage } from "../services/queue-storage.ts"
import { RoomNs } from "../services/room-ns.ts"
import type { RpcFailed } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { newRoomId } from "./ids.ts"
import { parseMmKey } from "./matchmaker-key.ts"
import type { MmKey } from "./matchmaker-key.ts"

/** What one Matchmaker instance keeps in memory. Eviction drops it, and with it the loop that was running. */
type MatchmakerMemory = {
	/** The `mm:{mode}:{preset}` name: a claim names it, so a user queued elsewhere refuses. */
	readonly key: MmKey
	readonly setup: MatchSetup
	/** Held while the list is read and changed, and never across a call to another object. */
	readonly lock: Semaphore.Semaphore
	/** True from the moment a pairing loop starts until it finds fewer than two waiting. */
	readonly pairing: Ref.Ref<boolean>
}

/** A call that may fail without stopping the pairing: it is tried again, and then the failure is logged. */
const orLog = <A, R>(what: string, effect: Effect.Effect<A, RpcFailed, R>) =>
	effect.pipe(
		retryRpc,
		Effect.catchTag("RpcFailed", (error) => Effect.logWarning(`${what} failed`, error)),
	)

/** Removes users from the list. A user who is not in it is not an error. */
const remove = Effect.fn("matchmaker.remove")(
	function* (memory: MatchmakerMemory, userIds: ReadonlyArray<UserId>) {
		const storage = yield* QueueStorage
		yield* memory.lock.withPermit(
			Effect.gen(function* () {
				const waiting = yield* storage.waiting
				const kept = waiting.filter((entry) => !userIds.includes(entry.userId))
				if (kept.length !== waiting.length) {
					yield* storage.setWaiting(kept)
				}
			}),
		)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/**
 * `claim` for one user. `StatusConflict` means they left the queue, and an unreachable User object cannot be paired
 * either: both give `None`, and the caller drops that user.
 */
const claim = Effect.fn("matchmaker.claim")(
	function* (key: MmKey, userId: UserId, roomId: RoomId) {
		const users = yield* UserNs
		return Option.some(yield* users.claim(userId, roomId, key))
	},
	(effect) =>
		effect.pipe(
			retryRpc,
			Effect.catchTags({
				StatusConflict: () => Effect.succeed(Option.none<PlayerCard>()),
				RpcFailed: (error) =>
					Effect.logWarning("claim failed, the user is dropped", error).pipe(
						Effect.as(Option.none<PlayerCard>()),
					),
			}),
		),
)

/** Draws the seat that moves first. */
const randomSeat = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	const [byte] = yield* random.randomBytes(1)
	return (byte ?? 0) % 2 === 0 ? ("A" as const) : ("B" as const)
}).pipe(Effect.orDie)

/**
 * `Room.init`, retried. When it still fails, both users go back to `idle`, both leave the list, and the Matchmaker dies:
 * the room never existed, and "Error policy" names no better answer.
 */
const startRoom = Effect.fn("matchmaker.startRoom")(
	function* (
		memory: MatchmakerMemory,
		roomId: RoomId,
		seats: { readonly A: UserId; readonly B: UserId },
		firstSeat: Seat,
	) {
		const rooms = yield* RoomNs
		yield* rooms.init(roomId, memory.setup, seats, firstSeat)
	},
	(effect, memory, roomId, seats) =>
		effect.pipe(
			retryRpc,
			Effect.catchTag("RpcFailed", (error) =>
				Effect.gen(function* () {
					const users = yield* UserNs
					yield* Effect.forEach(
						[seats.A, seats.B],
						(userId) => orLog("release", users.release(userId, roomId)),
						{ concurrency: 2 },
					)
					yield* remove(memory, [seats.A, seats.B])
					return yield* Effect.die(error)
				}),
			),
		),
)

/**
 * Pairs the two at the front of the list. The first user is claimed before the second. When the second's claim fails,
 * the first holds a room that will never exist, so `unclaim` puts them back to `queued`, and they stay first.
 */
const pairTwo = Effect.fn("matchmaker.pairTwo")(function* (
	memory: MatchmakerMemory,
	first: UserId,
	second: UserId,
) {
	const users = yield* UserNs
	const roomId = yield* newRoomId.pipe(Effect.orDie)
	// Drawn once, before any retry: a repeated `init` must carry the same arguments.
	const firstSeat = yield* randomSeat
	const cardA = yield* claim(memory.key, first, roomId)
	if (Option.isNone(cardA)) {
		return yield* remove(memory, [first])
	}
	const cardB = yield* claim(memory.key, second, roomId)
	if (Option.isNone(cardB)) {
		yield* orLog("unclaim", users.unclaim(first, roomId))
		return yield* remove(memory, [second])
	}
	yield* startRoom(memory, roomId, { A: first, B: second }, firstSeat)
	yield* remove(memory, [first, second])
	// A lost `match:found` is sent again when the user opens the lobby socket.
	yield* Effect.all(
		[
			orLog("notifyMatch", users.notifyMatch(first, roomId, cardB.value)),
			orLog("notifyMatch", users.notifyMatch(second, roomId, cardA.value)),
		],
		{ concurrency: 2 },
	)
})

/** The first two waiting, or `None` after the loop is marked finished. Both happen under the lock, so no `join` falls between them. */
const nextPair = Effect.fn("matchmaker.nextPair")(
	function* (memory: MatchmakerMemory) {
		const storage = yield* QueueStorage
		return yield* memory.lock.withPermit(
			Effect.gen(function* () {
				const [first, second] = yield* storage.waiting
				if (first === undefined || second === undefined) {
					yield* Ref.set(memory.pairing, false)
					return Option.none()
				}
				return Option.some({ first: first.userId, second: second.userId })
			}),
		)
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** Pairs the front two until fewer than two wait. Only one loop runs at a time: a `join` meanwhile adds to the list, and this loop picks it up. */
const pairWhileTwo = Effect.fn("matchmaker.pairWhileTwo")(
	function* (memory: MatchmakerMemory) {
		const pairNext = Effect.gen(function* () {
			const pair = yield* nextPair(memory)
			if (Option.isNone(pair)) {
				return false
			}
			yield* pairTwo(memory, pair.value.first, pair.value.second)
			return true
		})
		yield* pairNext.pipe(Effect.repeat({ while: (more) => more }))
	},
	(effect, memory) =>
		// A loop that dies must not leave the flag set, or no later `join` could pair anyone.
		effect.pipe(Effect.onError(() => Ref.set(memory.pairing, false))),
)

/** `join(userId)`: adds the user once, and starts the pairing loop when two wait and none is running. */
const join = Effect.fn("matchmaker.join")(
	function* (memory: MatchmakerMemory, userId: UserId) {
		const storage = yield* QueueStorage
		const joinedAt = yield* Clock.currentTimeMillis
		const startsLoop = yield* memory.lock.withPermit(
			Effect.gen(function* () {
				const waiting = yield* storage.waiting
				const listed = waiting.some((entry) => entry.userId === userId)
				const next = listed ? waiting : [...waiting, { userId, joinedAt }]
				if (!listed) {
					yield* storage.setWaiting(next)
				}
				// Test and set in one step, so two joins never start two loops.
				return yield* Ref.modify(memory.pairing, (busy) => {
					const start = !busy && next.length >= 2
					return [start, busy || start] as const
				})
			}),
		)
		if (startsLoop) {
			yield* pairWhileTwo(memory)
		}
	},
	(effect) => effect.pipe(Effect.catchTag("StorageFailed", Effect.die)),
)

/** `leave(userId)`: removes the user. A user who is not waiting, or who was paired already, changes nothing. */
const leave = (memory: MatchmakerMemory, userId: UserId) => remove(memory, [userId])

/**
 * The Matchmaker's methods, over the services in the context. The Durable Object calls this in its constructor.
 * The waiting list lives in storage. Only the lock and the loop's flag live in memory, and an evicted object loses
 * its loop with them.
 */
const make = Effect.fn("matchmaker.make")(function* (options: { readonly key: MmKey }) {
	// The key's pattern has checked both, so a key that does not parse is a bug.
	const { mode, preset } = yield* Effect.fromOption(parseMmKey(options.key)).pipe(Effect.orDie)
	const services = Context.make(QueueStorage, yield* QueueStorage).pipe(
		Context.add(UserNs, yield* UserNs),
		Context.add(RoomNs, yield* RoomNs),
		Context.add(SecureRandom.SecureRandom, yield* SecureRandom.SecureRandom),
	)
	const memory: MatchmakerMemory = {
		key: options.key,
		setup: { rules: presetRules(preset, mode), preset },
		lock: yield* Semaphore.make(1),
		pairing: yield* Ref.make(false),
	}
	return {
		join: (userId: UserId) => join(memory, userId).pipe(Effect.provideContext(services)),
		leave: (userId: UserId) => leave(memory, userId).pipe(Effect.provideContext(services)),
	}
})

/** The Matchmaker's methods. `layerMatchmaker` builds them over QueueStorage, UserNs, RoomNs and SecureRandom. */
export class MatchmakerMethods extends Context.Service<
	MatchmakerMethods,
	Effect.Success<ReturnType<typeof make>>
>()("MatchmakerMethods") {}

export const layerMatchmaker = (options: Parameters<typeof make>[0]) =>
	Layer.effect(MatchmakerMethods, make(options))
