import { ClientMsg } from "@damdaman/protocol"
import type {
	Api,
	InviteClosedReason,
	InviteId,
	InviteIn,
	PlayerCard,
	RoomId,
	UserId,
} from "@damdaman/protocol"
import { Effect, Layer, Option, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { layerUser, UserMethods } from "../src/domain/user.ts"
import { mmKey } from "../src/domain/matchmaker-key.ts"
import type { MmKey } from "../src/domain/matchmaker-key.ts"
import { Alarm } from "../src/services/alarm.ts"
import { Friends } from "../src/services/friends.ts"
import { D1Failed } from "../src/services/db.ts"
import { MatchmakerNs } from "../src/services/matchmaker-ns.ts"
import type { Profile } from "../src/services/profiles.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import type { RoomNs } from "../src/services/room-ns.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { layerKv } from "../src/services/user-storage.ts"
import type { Kv, StoredValue } from "../src/services/user-storage.ts"
import { alice, fakeRoomNs, fakeSockets, memoryProfiles, roomId, testClock } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"
import { fakeInviteLimiter } from "./rate-limit-fakes.ts"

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
		deleteAll: () => {
			map.clear()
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
		/** What the object calls on other users. The default records the calls and answers. */
		users?: Layer.Layer<UserNs>
		/** What the object calls to start a room. The default records the calls and answers. */
		rooms?: Layer.Layer<RoomNs>
		/** What counts `invite:send`. The default allows every send. */
		inviteLimiter?: ReturnType<typeof fakeInviteLimiter>
		/** Who is friends with whom. The default has no friends. */
		friends?: Layer.Layer<Friends>
		/** Objects that talk to each other share one clock. */
		clock?: ReturnType<typeof testClock>
	} = {},
) => {
	const userId = options.userId ?? alice
	const kv = memoryKv(options.seed)
	const sockets = fakeSockets()
	const profiles = memoryProfiles(options.profiles ?? {})
	const clock = options.clock ?? testClock(1_700_000_000_000)
	const alarm = fakeAlarm()
	const services = Layer.mergeAll(
		layerKv(kv),
		sockets.layer,
		profiles.layer,
		alarm.layer,
		SecureRandom.layerWebCrypto,
		options.matchmaker ?? fakeMatchmakerNs().layer,
		options.users ?? fakeUserNs().layer,
		options.rooms ?? fakeRoomNs().layer,
		(options.inviteLimiter ?? fakeInviteLimiter()).layer,
		options.friends ?? memoryFriends([]).layer,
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
			deliverInvite: (invite: InviteIn) => run(user.deliverInvite(invite)),
			deliverInviteExit: (invite: InviteIn) => runExit(user.deliverInvite(invite)),
			acceptInvite: (inviteId: InviteId, inviteeId: UserId) =>
				run(user.acceptInvite(inviteId, inviteeId)),
			acceptInviteExit: (inviteId: InviteId, inviteeId: UserId) =>
				runExit(user.acceptInvite(inviteId, inviteeId)),
			declineInvite: (inviteId: InviteId, inviteeId: UserId, reason: InviteClosedReason) =>
				run(user.declineInvite(inviteId, inviteeId, reason)),
			closeInvite: (inviteId: InviteId, reason: InviteClosedReason) =>
				run(user.closeInvite(inviteId, reason)),
			friendsChanged: () => run(user.friendsChanged()),
			presence: () => run(user.presence()),
			checkClosableExit: () => runExit(user.checkClosable()),
			closeAccountExit: () => runExit(user.closeAccount()),
			/** The Durable Object's alarm, fired by hand. */
			alarm: () => run(user.alarm()),
			/** Sends a message encoded as the client would. */
			send: (socket: FakeSocket, msg: ClientMsg) =>
				run(user.webSocketMessage(socket, encodeClient(msg))),
			/** Sends a frame as it is, for input the client would never send. */
			sendFrame: (socket: FakeSocket, frame: string | ArrayBuffer) =>
				run(user.webSocketMessage(socket, frame)),
		}
	}
	return { userId, kv, sockets, profiles, clock, alarm, build }
}

/** The card a user shows to an opponent in these tests. */
export const cardOf = (userId: UserId): PlayerCard => ({
	userId,
	name: `Player ${userId.slice(3, 5)}`,
	avatarUrl: null,
	connected: true,
})

/**
 * `Friends` from a list of pairs, in either order. The first `failFirst` checks fail like D1 would.
 */
export const memoryFriends = (
	pairs: ReadonlyArray<readonly [UserId, UserId]>,
	options: { failFirst?: number } = {},
) => {
	let failures = options.failFirst ?? 0
	const checks: Array<readonly [UserId, UserId]> = []
	const layer = Layer.succeed(Friends, {
		areFriends: (a, b) =>
			Effect.suspend(() => {
				checks.push([a, b])
				return failures-- > 0
					? Effect.fail(new D1Failed({ message: "D1 is down" }))
					: Effect.succeed(pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a)))
			}),
	})
	return { layer, checks }
}

/** Everyone but yourself is a friend: for the worlds that wire several users together. */
export const everyoneFriends = Layer.succeed(Friends, {
	areFriends: (a, b) => Effect.succeed(a !== b),
})

/** `Alarm` that records each time it is set. A test fires the object's `alarm` by hand. */
export const fakeAlarm = () => {
	const sets: Array<Option.Option<number>> = []
	const layer = Layer.succeed(Alarm, {
		set: (at) =>
			Effect.sync(() => {
				sets.push(at)
			}),
	})
	/** When the alarm is set to fire now, in epoch milliseconds. */
	return { sets, layer, at: () => sets.at(-1) ?? Option.none<number>() }
}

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
 * `RpcFailed`, and then the first `dieFirst` calls die with a defect. A failed call is recorded too, like a request
 * that reached the object and lost the answer.
 */
export const fakeUserNs = (
	options: {
		failFirst?: number
		dieFirst?: number
		/** What `presence` answers for a user: `"fail"` is an `RpcFailed`, `"die"` a defect, `"hang"` never answers. Other users are offline. */
		presence?: Readonly<Record<string, Api.PresenceInfo | "fail" | "die" | "hang">>
	} = {},
) => {
	let failures = options.failFirst ?? 0
	let defects = options.dieFirst ?? 0
	const calls: Array<{ method: string; userId: string; args: ReadonlyArray<unknown> }> = []
	/** The headers of each forwarded request, in the order of the `fetch` entries of `calls`. */
	const headers: Array<Record<string, string>> = []
	const attempt = (method: string, userId: UserId, args: ReadonlyArray<unknown> = []) =>
		Effect.suspend(() => {
			calls.push({ method, userId, args })
			if (failures-- > 0) {
				return Effect.fail(new RpcFailed({ target: userId, message: "the User did not answer" }))
			}
			return defects-- > 0 ? Effect.die("the User threw") : Effect.void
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
		deliverInvite: (userId, invite) => attempt("deliverInvite", userId, [invite]),
		acceptInvite: (userId, inviteId, inviteeId) =>
			attempt("acceptInvite", userId, [inviteId, inviteeId]).pipe(
				Effect.as({ roomId, opponent: cardOf(userId) }),
			),
		declineInvite: (userId, inviteId, inviteeId, reason) =>
			attempt("declineInvite", userId, [inviteId, inviteeId, reason]),
		closeInvite: (userId, inviteId, reason) => attempt("closeInvite", userId, [inviteId, reason]),
		checkClosable: (userId) => attempt("checkClosable", userId),
		friendsChanged: (userId) => attempt("friendsChanged", userId),
		presence: (userId) =>
			Effect.suspend(() => {
				calls.push({ method: "presence", userId, args: [] })
				const answer = options.presence?.[userId] ?? { presence: "offline", invitable: false }
				if (answer === "fail") {
					return Effect.fail(new RpcFailed({ target: userId, message: "the User did not answer" }))
				}
				if (answer === "die") {
					return Effect.die("the User threw")
				}
				return answer === "hang" ? Effect.never : Effect.succeed(answer)
			}),
		closeAccount: (userId) => attempt("closeAccount", userId),
	})
	return { calls, headers, layer }
}
