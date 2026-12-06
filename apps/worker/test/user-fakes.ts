import { ClientMsg } from "@damdaman/protocol"
import type { PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { layerUser, UserMethods } from "../src/domain/user.ts"
import { mmKey } from "../src/domain/matchmaker-key.ts"
import type { MmKey } from "../src/domain/matchmaker-key.ts"
import { MatchmakerNs } from "../src/services/matchmaker-ns.ts"
import type { Profile } from "../src/services/profiles.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { layerKv } from "../src/services/user-storage.ts"
import type { Kv, StoredValue } from "../src/services/user-storage.ts"
import { alice, fakeSockets, memoryProfiles, testClock } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"

/** A Map as a key-value storage. A test keeps the Map to look inside. */
export const memoryKv = (
	seed: Iterable<readonly [string, StoredValue]> = [],
): Kv & { map: Map<string, StoredValue> } => {
	const map = new Map<string, StoredValue>(seed)
	return {
		map,
		get: (key) => Promise.resolve(map.get(key)),
		put: (key, value) => {
			map.set(key, structuredClone(value))
			return Promise.resolve()
		},
	}
}

/** The Matchmaker the tests queue on unless they say otherwise. */
export const klasik16 = mmKey({ mode: 16, preset: "klasik" })

const encodeClient = Schema.encodeSync(Schema.fromJsonString(ClientMsg))

/**
 * One User object over in-memory services. `build()` is the object's constructor, so calling it again over the same
 * storage is a wake from hibernation. Sockets, storage and clock outlive the build, like the runtime's do.
 */
export const userHarness = (
	options: {
		userId?: UserId
		seed?: Iterable<readonly [string, StoredValue]>
		profiles?: Readonly<Record<string, Profile>>
		/** What the object calls to join and leave a queue. The default records the calls and answers. */
		matchmaker?: Layer.Layer<MatchmakerNs>
	} = {},
) => {
	const userId = options.userId ?? alice
	const kv = memoryKv(options.seed)
	const sockets = fakeSockets()
	const profiles = memoryProfiles(options.profiles ?? {})
	const clock = testClock(1_700_000_000_000)
	const services = Layer.mergeAll(
		layerKv(kv),
		sockets.layer,
		profiles.layer,
		options.matchmaker ?? fakeMatchmakerNs().layer,
	)
	const run = <A, E>(effect: Effect.Effect<A, E>) => clock.runtime.runPromise(effect)
	const runExit = <A, E>(effect: Effect.Effect<A, E>) => clock.runtime.runPromiseExit(effect)
	const build = async () => {
		const user = await run(
			UserMethods.pipe(Effect.provide(layerUser({ userId }).pipe(Layer.provide(services)))),
		)
		return {
			/** Opens a lobby socket, like one more tab. */
			connect: async () => {
				const before = sockets.all.length
				await run(user.fetch)
				return sockets.all[before] as FakeSocket
			},
			claim: (roomId: RoomId, key: MmKey = klasik16) => run(user.claim(roomId, key)),
			claimExit: (roomId: RoomId, key: MmKey = klasik16) => runExit(user.claim(roomId, key)),
			unclaim: (roomId: RoomId) => run(user.unclaim(roomId)),
			notifyMatch: (...args: Parameters<typeof user.notifyMatch>) => run(user.notifyMatch(...args)),
			moveRoom: (oldId: RoomId, newId: RoomId) => run(user.moveRoom(oldId, newId)),
			release: (roomId: RoomId) => run(user.release(roomId)),
			setProfile: (profile: Profile) => run(user.setProfile(profile)),
			profile: () => run(user.profile),
			profileExit: () => runExit(user.profile),
			/** Sends a message encoded as the client would. */
			send: (socket: FakeSocket, msg: ClientMsg) =>
				run(user.webSocketMessage(socket, encodeClient(msg))),
			/** Sends a frame as it is, for input the client would never send. */
			sendFrame: (socket: FakeSocket, frame: string | ArrayBuffer) =>
				run(user.webSocketMessage(socket, frame)),
		}
	}
	return { userId, kv, sockets, profiles, clock, build }
}

/** The card a user shows to an opponent in these tests. */
export const cardOf = (userId: UserId): PlayerCard => ({
	userId,
	name: `Player ${userId.slice(3, 5)}`,
	avatarUrl: null,
	connected: true,
})

/**
 * `MatchmakerNs` that records each call and answers. The first `failFirst` calls of either kind fail with `RpcFailed`.
 */
export const fakeMatchmakerNs = (options: { failFirst?: number } = {}) => {
	let failures = options.failFirst ?? 0
	const calls: Array<{ method: string; key: MmKey; userId: UserId }> = []
	const attempt = (method: string, key: MmKey, userId: UserId) =>
		Effect.suspend(() => {
			calls.push({ method, key, userId })
			return failures-- > 0
				? Effect.fail(new RpcFailed({ target: key, message: "the Matchmaker did not answer" }))
				: Effect.void
		})
	const layer = Layer.succeed(MatchmakerNs, {
		join: (key, userId) => attempt("join", key, userId),
		leave: (key, userId) => attempt("leave", key, userId),
	})
	return { calls, layer }
}

/**
 * `UserNs` that records each call. `fetch` answers 200. The first `failFirst` calls of any kind fail with
 * `RpcFailed`. A failed call is recorded too, like a request that reached the object and lost the answer.
 */
export const fakeUserNs = (options: { failFirst?: number } = {}) => {
	let failures = options.failFirst ?? 0
	const calls: Array<{ method: string; userId: string; args: ReadonlyArray<unknown> }> = []
	/** The headers of each forwarded request, in the order of the `fetch` entries of `calls`. */
	const headers: Array<Record<string, string>> = []
	const attempt = (method: string, userId: UserId, args: ReadonlyArray<unknown> = []) =>
		Effect.suspend(() => {
			calls.push({ method, userId, args })
			return failures-- > 0
				? Effect.fail(new RpcFailed({ target: userId, message: "the User did not answer" }))
				: Effect.void
		})
	const layer = Layer.succeed(UserNs, {
		fetch: (userId, request) =>
			Effect.suspend(() => {
				headers.push({ ...request.headers })
				return attempt("fetch", userId).pipe(Effect.as(HttpServerResponse.text("user")))
			}),
		claim: (userId, roomId, key) =>
			attempt("claim", userId, [roomId, key]).pipe(Effect.as(cardOf(userId))),
		unclaim: (userId, roomId) => attempt("unclaim", userId, [roomId]),
		notifyMatch: (userId, roomId, opponent) => attempt("notifyMatch", userId, [roomId, opponent]),
		moveRoom: (userId, oldId, newId) => attempt("moveRoom", userId, [oldId, newId]),
		release: (userId, roomId) => attempt("release", userId, [roomId]),
		setProfile: (userId, profile) => attempt("setProfile", userId, [profile]),
	})
	return { calls, headers, layer }
}
