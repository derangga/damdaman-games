import type { PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { Effect, Layer, ManagedRuntime } from "effect"
import { SecureRandom } from "effect/crypto"
import { layerMatchmaker, MatchmakerMethods } from "../src/domain/matchmaker.ts"
import type { MmKey } from "../src/domain/matchmaker-key.ts"
import type { StatusConflict } from "../src/domain/user-status.ts"
import { layerQueueKv } from "../src/services/queue-storage.ts"
import { MatchmakerNs } from "../src/services/matchmaker-ns.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import type { RoomNs } from "../src/services/room-ns.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { cardOf, klasik16, memoryKv, userHarness } from "./user-fakes.ts"

/** Lets pending work of the fakes run. */
export const pause = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms)
	})

/** A promise a test opens by hand: it holds a call of a fake until then. */
export const gate = () => {
	let open = () => {}
	const opened = new Promise<void>((resolve) => {
		open = resolve
	})
	return { opened, open }
}

type Call = { method: string; userId: UserId; roomId: RoomId; card: PlayerCard | undefined }

/**
 * `UserNs` for a Matchmaker alone: every call is recorded, and `claim` answers with the user's card unless `claim`
 * says otherwise. A test holds a claim with `hold`.
 */
export const scriptedUserNs = (
	options: {
		claim?: (userId: UserId, roomId: RoomId) => Effect.Effect<void, RpcFailed | StatusConflict>
		failNotify?: number
	} = {},
) => {
	const calls: Array<Call> = []
	/** The Matchmaker key each claim named. */
	const claimKeys: Array<MmKey> = []
	const held = new Map<UserId, Promise<void>>()
	let notifyFailures = options.failNotify ?? 0
	const record = (method: string, userId: UserId, roomId: RoomId, card?: PlayerCard) => {
		calls.push({ method, userId, roomId, card })
	}
	const never = Effect.die("not used by the Matchmaker")
	const layer = Layer.succeed(UserNs, {
		fetch: () => never,
		claim: (userId, roomId, key) =>
			Effect.suspend(() => {
				record("claim", userId, roomId)
				claimKeys.push(key)
				return Effect.promise(() => held.get(userId) ?? Promise.resolve()).pipe(
					Effect.andThen(options.claim?.(userId, roomId) ?? Effect.void),
					Effect.as(cardOf(userId)),
				)
			}),
		unclaim: (userId, roomId) => Effect.sync(() => record("unclaim", userId, roomId)),
		notifyMatch: (userId, roomId, opponent) =>
			Effect.suspend(() => {
				record("notifyMatch", userId, roomId, opponent)
				return notifyFailures-- > 0
					? Effect.fail(new RpcFailed({ target: userId, message: "the User did not answer" }))
					: Effect.void
			}),
		moveRoom: () => never,
		release: (userId, roomId) => Effect.sync(() => record("release", userId, roomId)),
		setProfile: () => never,
		openInvite: () => never,
		deliverInvite: () => never,
		acceptInvite: () => never,
		declineInvite: () => never,
		closeInvite: () => never,
		checkClosable: () => never,
		friendsChanged: () => never,
		presence: () => never,
		closeAccount: () => never,
	})
	return {
		calls,
		claimKeys,
		layer,
		/** Holds the user's claim until the returned function runs. */
		hold: (userId: UserId) => {
			const g = gate()
			held.set(userId, g.opened)
			return g.open
		},
		called: (method: string) => calls.filter((call) => call.method === method),
		/** The room of the first claim. */
		firstRoom: () => {
			const claim = calls.find((call) => call.method === "claim")
			if (claim === undefined) {
				throw new Error("no claim was made")
			}
			return claim.roomId
		},
	}
}

/**
 * One Matchmaker over in-memory services, in a runtime with the real clock: its retries wait for real. `build()` is
 * the object's constructor, so calling it again over the same storage is a wake after eviction.
 */
export const matchmakerHarness = (options: {
	users: Layer.Layer<UserNs>
	rooms: Layer.Layer<RoomNs>
	key?: MmKey
}) => {
	const kv = memoryKv()
	const runtime = ManagedRuntime.make(Layer.empty)
	const services = Layer.mergeAll(
		layerQueueKv(kv),
		options.users,
		options.rooms,
		SecureRandom.layerWebCrypto,
	)
	const build = async () => {
		const mm = await runtime.runPromise(
			MatchmakerMethods.pipe(
				Effect.provide(
					layerMatchmaker({ key: options.key ?? klasik16 }).pipe(Layer.provide(services)),
				),
			),
		)
		return {
			join: (userId: UserId) => runtime.runPromise(mm.join(userId)),
			joinExit: (userId: UserId) => runtime.runPromiseExit(mm.join(userId)),
			leave: (userId: UserId) => runtime.runPromise(mm.leave(userId)),
		}
	}
	/** The ids on the waiting list, first in line first. */
	const waiting = () =>
		((kv.map.get("waiting") ?? []) as ReadonlyArray<{ userId: string }>).map((e) => e.userId)
	return { kv, build, waiting }
}

/**
 * The whole queue in process: User objects and one Matchmaker per key, each calling the others through the real
 * methods. `holdClaim` holds a user's `claim` until a test opens it.
 */
export const world = (options: { roomFailures?: number } = {}) => {
	const rooms = fakeRoomNs({ failFirst: options.roomFailures })
	const players = new Map<UserId, Awaited<ReturnType<typeof player>>>()
	const matchmakers = new Map<
		MmKey,
		Awaited<ReturnType<ReturnType<typeof matchmakerHarness>["build"]>>
	>()
	const harnesses = new Map<MmKey, ReturnType<typeof matchmakerHarness>>()
	const held = new Map<UserId, Promise<void>>()
	const who = (userId: UserId) => {
		const found = players.get(userId)
		if (found === undefined) {
			throw new Error(`unknown player ${userId}`)
		}
		return found
	}
	// A call that rejects, because the Matchmaker died, reaches the User object as `RpcFailed`, as in production.
	const call = (key: MmKey, run: () => Promise<void>) =>
		Effect.tryPromise({
			try: run,
			catch: (error) => new RpcFailed({ target: key, message: String(error) }),
		})
	const matchmakerLayer = Layer.succeed(MatchmakerNs, {
		join: (key, userId) => call(key, () => matchmakers.get(key)!.join(userId)),
		leave: (key, userId) => call(key, () => matchmakers.get(key)!.leave(userId)),
	})
	const never = Effect.die("not used")
	const usersLayer = Layer.succeed(UserNs, {
		fetch: () => never,
		claim: (userId, roomId, key) =>
			Effect.promise(() => held.get(userId) ?? Promise.resolve()).pipe(
				Effect.andThen(Effect.promise(() => who(userId).user.claimExit(roomId, key))),
				Effect.flatten,
			),
		unclaim: (userId, roomId) => Effect.promise(() => who(userId).user.unclaim(roomId)),
		notifyMatch: (userId, roomId, opponent) =>
			Effect.promise(() => who(userId).user.notifyMatch(roomId, opponent)),
		moveRoom: () => never,
		release: (userId, roomId) => Effect.promise(() => who(userId).user.release(roomId)),
		setProfile: () => never,
		openInvite: () => never,
		deliverInvite: () => never,
		acceptInvite: () => never,
		declineInvite: () => never,
		closeInvite: () => never,
		checkClosable: () => never,
		friendsChanged: () => never,
		presence: () => never,
		closeAccount: () => never,
	})
	const player = async (userId: UserId, name: string) => {
		const h = userHarness({
			userId,
			profiles: { [userId]: { name, avatarUrl: null } },
			matchmaker: matchmakerLayer,
		})
		const user = await h.build()
		return { h, user, socket: await user.connect() }
	}
	const start = async (userId: UserId, name: string) => {
		const added = await player(userId, name)
		players.set(userId, added)
		return added
	}
	const matchmaker = async (key: MmKey) => {
		const harness = matchmakerHarness({ users: usersLayer, rooms: rooms.layer, key })
		harnesses.set(key, harness)
		matchmakers.set(key, await harness.build())
		return harness
	}
	return {
		rooms,
		start,
		matchmaker,
		who,
		harness: (key: MmKey) => harnesses.get(key)!,
		holdClaim: (userId: UserId) => {
			const g = gate()
			held.set(userId, g.opened)
			return g.open
		},
	}
}
