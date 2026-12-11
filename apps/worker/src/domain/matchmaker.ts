import { presetRules } from "@damdaman/engine"
import type { MatchSetup, PlayerCard, RoomId, Seat, UserId } from "@damdaman/protocol"
import { Clock, Context, Effect, Layer, Option, Ref, Semaphore } from "effect"
import { SecureRandom } from "effect/crypto"
import { QueueStorage } from "../services/queue-storage.ts"
import { RoomNs } from "../services/room-ns.ts"
import type { RpcFailed } from "../services/room-ns.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { newRoomId, randomSeat } from "./ids.ts"
import { parseMmKey } from "./matchmaker-key.ts"
import type { MmKey } from "./matchmaker-key.ts"

type MatchmakerMemory = {
	readonly key: MmKey
	readonly setup: MatchSetup
	/** Held while the list is read and changed, and never across a call to another object. */
	readonly lock: Semaphore.Semaphore
	readonly pairing: Ref.Ref<boolean>
}

const orLog = <A, R>(what: string, effect: Effect.Effect<A, RpcFailed, R>) =>
	effect.pipe(
		retryRpc,
		Effect.catchTag("RpcFailed", (error) => Effect.logWarning(`${what} failed`, error)),
	)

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

const drawSeat = randomSeat.pipe(Effect.orDie)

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

const pairTwo = Effect.fn("matchmaker.pairTwo")(function* (
	memory: MatchmakerMemory,
	first: UserId,
	second: UserId,
) {
	const users = yield* UserNs
	const roomId = yield* newRoomId.pipe(Effect.orDie)
	// Drawn once, before any retry: a repeated `init` must carry the same arguments.
	const firstSeat = yield* drawSeat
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

/** Reads and clears the flag under the lock, so no `join` falls between the two. */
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

const leave = (memory: MatchmakerMemory, userId: UserId) => remove(memory, [userId])

const make = Effect.fn("matchmaker.make")(function* (options: { readonly key: MmKey }) {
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

export class MatchmakerMethods extends Context.Service<
	MatchmakerMethods,
	Effect.Success<ReturnType<typeof make>>
>()("MatchmakerMethods") {}

export const layerMatchmaker = (options: Parameters<typeof make>[0]) =>
	Layer.effect(MatchmakerMethods, make(options))
