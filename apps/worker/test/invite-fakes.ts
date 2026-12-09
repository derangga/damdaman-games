import type { UserId } from "@damdaman/protocol"
import { Effect, Layer } from "effect"
import type { Exit } from "effect"
import type { Profile } from "../src/services/profiles.ts"
import { RoomNs, RpcFailed } from "../src/services/room-ns.ts"
import type { StoredValue } from "../src/services/user-storage.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { fakeRoomNs, roomId, testClock } from "./room-fakes.ts"
import { everyoneFriends, userHarness } from "./user-fakes.ts"

/** A call a test holds: `reached` says the call is parked, and `release` lets it go on. */
export type Hold = { readonly reached: Promise<void>; readonly release: () => void }

/** What a user's storage starts with. */
type Seed = Iterable<readonly [string, StoredValue]>

/** The calls between User objects, and the room start, that a test can hold or fail. */
type Call = "deliverInvite" | "acceptInvite" | "declineInvite" | "closeInvite" | "init"

/**
 * User objects wired to each other in process, over one clock and one recording Room. A call between objects runs the
 * real method of the target, so a test sees the real handlers answer each other. `hold(call, target)` parks the next
 * such call before it reaches the target, like a call that is still on its way, and the test acts meanwhile. `fail`
 * makes the next calls of a kind fail with `RpcFailed`, as the platform would.
 */
export const inviteWorld = () => {
	const clock = testClock(1_700_000_000_000)
	const rooms = fakeRoomNs()
	const players = new Map<UserId, Awaited<ReturnType<typeof player>>>()
	const holds = new Map<string, { reached: () => void; released: Promise<void> }>()
	const failures = new Map<Call, number>()
	const lost = new Map<Call, number>()
	/** Every call between objects, in order, including the held and the failed. */
	const calls: Array<{ call: Call; target: string }> = []

	const who = (userId: UserId) => {
		const found = players.get(userId)
		if (found === undefined) {
			throw new Error(`unknown player ${userId}`)
		}
		return found
	}

	/** Records the call, parks it if a test holds it, and fails it if a test said so. */
	const enter = (call: Call, target: string) =>
		Effect.gen(function* () {
			calls.push({ call, target })
			const held = holds.get(`${call}:${target}`)
			if (held !== undefined) {
				holds.delete(`${call}:${target}`)
				held.reached()
				yield* Effect.promise(() => held.released)
			}
			const left = failures.get(call) ?? 0
			if (left > 0) {
				failures.set(call, left - 1)
				return yield* new RpcFailed({
					target: call === "init" ? roomId : (target as UserId),
					message: `the ${call} did not answer`,
				})
			}
		})

	/** The target ran and answered, and the answer is lost: the caller sees `RpcFailed`, though the target committed. */
	const answered =
		(call: Call, target: string) =>
		<A, E>(effect: Effect.Effect<A, E | RpcFailed>): Effect.Effect<A, E | RpcFailed> =>
			Effect.exit(effect).pipe(
				Effect.flatMap((exit): Effect.Effect<A, E | RpcFailed> => {
					const left = lost.get(call) ?? 0
					if (left === 0) {
						return exit
					}
					lost.set(call, left - 1)
					return Effect.fail(
						new RpcFailed({ target: target as UserId, message: `the ${call} reply was lost` }),
					)
				}),
			)

	// A call that fails with a domain error reaches the caller as that error, as in production.
	const viaExit = <A, E>(run: () => Promise<Exit.Exit<A, E>>) =>
		Effect.promise(run).pipe(Effect.flatten)

	const never = Effect.die("not used")
	const usersLayer = Layer.succeed(UserNs, {
		fetch: () => never,
		claim: () => never,
		unclaim: () => never,
		notifyMatch: () => never,
		moveRoom: () => never,
		release: () => never,
		setProfile: () => never,
		deliverInvite: (userId, invite) =>
			enter("deliverInvite", userId).pipe(
				Effect.andThen(viaExit(() => who(userId).user.deliverInviteExit(invite))),
				answered("deliverInvite", userId),
			),
		acceptInvite: (userId, inviteId, inviteeId) =>
			enter("acceptInvite", userId).pipe(
				Effect.andThen(viaExit(() => who(userId).user.acceptInviteExit(inviteId, inviteeId))),
				answered("acceptInvite", userId),
			),
		declineInvite: (userId, inviteId, inviteeId, reason) =>
			enter("declineInvite", userId).pipe(
				Effect.andThen(
					Effect.promise(() => who(userId).user.declineInvite(inviteId, inviteeId, reason)),
				),
				answered("declineInvite", userId),
			),
		closeInvite: (userId, inviteId, reason) =>
			enter("closeInvite", userId).pipe(
				Effect.andThen(Effect.promise(() => who(userId).user.closeInvite(inviteId, reason))),
				answered("closeInvite", userId),
			),
		checkClosable: () => never,
		friendsChanged: () => never,
		presence: () => never,
		closeAccount: () => never,
	})

	const roomsLayer = Layer.effect(
		RoomNs,
		Effect.gen(function* () {
			const inner = yield* RoomNs
			return {
				fetch: inner.fetch,
				init: (...args: Parameters<(typeof inner)["init"]>) =>
					enter("init", "room").pipe(Effect.andThen(inner.init(...args))),
			}
		}),
	).pipe(Layer.provide(rooms.layer))

	/** Every player's profile, for the friend card an invite carries. The harnesses read it when they load. */
	const profiles: Record<string, Profile> = {}

	const player = async (userId: UserId, name: string, seed: Seed) => {
		profiles[userId] = { name, avatarUrl: null }
		const h = userHarness({
			userId,
			seed,
			profiles,
			clock,
			friends: everyoneFriends,
			users: usersLayer,
			rooms: roomsLayer,
		})
		const user = await h.build()
		return { h, user, socket: await user.connect(), userId, name }
	}

	return {
		clock,
		rooms,
		calls,
		who,
		/** The user's object, with a lobby socket open. */
		start: async (userId: UserId, name: string, seed: Seed = []) => {
			const added = await player(userId, name, seed)
			players.set(userId, added)
			return added
		},
		/** Parks the next `call` aimed at `target` (a user id, or `"room"` for `init`). */
		hold: (call: Call, target: string): Hold => {
			let reached = () => {}
			let release = () => {}
			const arrived = new Promise<void>((resolve) => {
				reached = resolve
			})
			const released = new Promise<void>((resolve) => {
				release = resolve
			})
			holds.set(`${call}:${target}`, { reached, released })
			return { reached: arrived, release }
		},
		/** The target runs the next `count` calls of this kind, then the caller gets `RpcFailed` instead of the answer. */
		loseReply: (call: Call, count: number) => {
			lost.set(call, count)
		},
		/** The next `count` calls of this kind fail with `RpcFailed`, before they reach the target. */
		fail: (call: Call, count: number) => {
			failures.set(call, count)
		},
		called: (call: Call) => calls.filter((one) => one.call === call),
	}
}
