import * as Cloudflare from "@alchemy.run/cloudflare"
import type * as cf from "@cloudflare/workers-types"
import type { RoomId, UserId } from "@damdaman/protocol"
import { resolveDurableObjectNamespace } from "alchemy/Workers/DurableObject"
import * as Effect from "effect/Effect"
import * as Predicate from "effect/Predicate"
import type { MmKey } from "./domain/matchmaker-key.ts"
import type { MatchmakerRpc } from "./objects/matchmaker.ts"
import type { Room } from "./objects/room.ts"
import type { User } from "./objects/user.ts"
import type { MatchmakerNs } from "./services/matchmaker-ns.ts"
import { RpcFailed } from "./services/room-ns.ts"
import type { RoomNs } from "./services/room-ns.ts"
import type { UserNs } from "./services/user-ns.ts"

/** A stub call that failed: the platform raised an error, or the object did not answer. */
const rpcFailed =
	(target: RoomId | UserId | MmKey) =>
	<E>(error: E) =>
		new RpcFailed({ target, message: String(error) })

/** A Room stub: the RPC methods and `fetch`. */
type RoomStub = ReturnType<Effect.Success<typeof Room>["getByName"]>

/** The Room namespace: the stubs of its objects, by room id. */
export type RoomBinding = { readonly getByName: (roomId: RoomId) => RoomStub }

/**
 * The Room namespace as the Worker's routes and the Matchmaker use it. A fresh room id cannot clash with an earlier
 * match, so `InitConflict` is a bug and dies.
 */
export const roomNs = (rooms: RoomBinding): RoomNs["Service"] => ({
	init: (roomId, setup, seats, firstSeat) =>
		rooms
			.getByName(roomId)
			.init(setup, seats, firstSeat)
			.pipe(Effect.catchTag("InitConflict", Effect.die), Effect.mapError(rpcFailed(roomId))),
	// The Room is addressed by name, and the name is the room id.
	fetch: (roomId, request) =>
		rooms
			.getByName(roomId)
			.fetch(request)
			.pipe(Effect.mapError(rpcFailed(roomId))),
})

/**
 * The Room namespace as the Room itself uses it, to set up the room of a rematch. `yield* Room` inside `Room.make` is a
 * cycle, like the User's. See `matchmakerBinding` for how this resolves and its limit.
 * shortcut: the same internal `resolveDurableObjectNamespace` and `Cloudflare.makeRpcStub`, as pinned by alchemy
 * 2.0.0-beta.88. Replace it when alchemy offers a binding that needs no layer.
 */
export const roomBinding = Effect.gen(function* () {
	const ns = yield* resolveDurableObjectNamespace<cf.DurableObjectNamespace>("Room")
	return {
		getByName: (roomId) => {
			if (ns === undefined) {
				throw new Error("The Room can only be called at runtime")
			}
			return Cloudflare.makeRpcStub<RoomStub>(ns.getByName(roomId), {
				traceContext: true,
				renew: () => ns.getByName(roomId),
			})
		},
	} satisfies RoomBinding
})

/** The error a User method may raise on purpose passes. Anything else is the platform's, and becomes `RpcFailed`. */
const keepDomain =
	<const Tag extends string>(userId: UserId, ...tags: ReadonlyArray<Tag>) =>
	<E>(error: E): Extract<E, { readonly _tag: Tag }> | RpcFailed =>
		isDomain(error, tags) ? error : rpcFailed(userId)(error)

const isDomain = <E, Tag extends string>(
	error: E,
	tags: ReadonlyArray<Tag>,
): error is Extract<E, { readonly _tag: Tag }> => tags.some((tag) => Predicate.isTagged(error, tag))

/** A User stub: the RPC methods and `fetch`. */
type UserStub = ReturnType<Effect.Success<typeof User>["getByName"]>

/** The User namespace: the stubs of its objects, by user id. */
export type UserBinding = { readonly getByName: (userId: UserId) => UserStub }

/**
 * The User namespace as the User object itself uses it, to call another user's object. `yield* User` inside `User.make`
 * is a cycle, like the Matchmaker's. See `matchmakerBinding` for how this resolves and its limit.
 * shortcut: the same internal `resolveDurableObjectNamespace` and `Cloudflare.makeRpcStub`, as pinned by alchemy
 * 2.0.0-beta.88. Replace it when alchemy offers a binding that needs no layer.
 */
export const userBinding = Effect.gen(function* () {
	const ns = yield* resolveDurableObjectNamespace<cf.DurableObjectNamespace>("User")
	return {
		getByName: (userId) => {
			if (ns === undefined) {
				throw new Error("The User can only be called at runtime")
			}
			return Cloudflare.makeRpcStub<UserStub>(ns.getByName(userId), {
				traceContext: true,
				renew: () => ns.getByName(userId),
			})
		},
	} satisfies UserBinding
})

/** The User namespace as the Worker's routes and the other objects use it. The User is addressed by name, and the name is the user id. */
export const userNs = (users: UserBinding): UserNs["Service"] => ({
	fetch: (userId, request) =>
		users
			.getByName(userId)
			.fetch(request)
			.pipe(Effect.mapError(rpcFailed(userId))),
	// `StatusConflict` is the caller's to handle: only the platform's own errors become `RpcFailed`.
	claim: (userId, roomId, key) =>
		users
			.getByName(userId)
			.claim(roomId, key)
			.pipe(
				Effect.mapError((error) =>
					Predicate.isTagged(error, "StatusConflict") ? error : rpcFailed(userId)(error),
				),
			),
	unclaim: (userId, roomId) =>
		users
			.getByName(userId)
			.unclaim(roomId)
			.pipe(Effect.mapError(rpcFailed(userId))),
	notifyMatch: (userId, roomId, opponent) =>
		users
			.getByName(userId)
			.notifyMatch(roomId, opponent)
			.pipe(Effect.mapError(rpcFailed(userId))),
	moveRoom: (userId, oldId, newId) =>
		users
			.getByName(userId)
			.moveRoom(oldId, newId)
			.pipe(Effect.mapError(rpcFailed(userId))),
	release: (userId, roomId) =>
		users
			.getByName(userId)
			.release(roomId)
			.pipe(Effect.mapError(rpcFailed(userId))),
	setProfile: (userId, profile) =>
		users
			.getByName(userId)
			.setProfile(profile)
			.pipe(Effect.mapError(rpcFailed(userId))),
	openInvite: (userId, inviteId, opener) =>
		users
			.getByName(userId)
			.openInvite(inviteId, opener)
			.pipe(
				Effect.mapError(
					keepDomain(userId, "InviteClosed", "InvalidTarget", "InviteTaken", "RpcFailed"),
				),
			),
	deliverInvite: (userId, invite) =>
		users
			.getByName(userId)
			.deliverInvite(invite)
			.pipe(Effect.mapError(keepDomain(userId, "Busy"))),
	acceptInvite: (userId, inviteId, inviteeId) =>
		users
			.getByName(userId)
			.acceptInvite(inviteId, inviteeId)
			.pipe(Effect.mapError(keepDomain(userId, "InviteClosed", "RpcFailed"))),
	declineInvite: (userId, inviteId, inviteeId, reason) =>
		users
			.getByName(userId)
			.declineInvite(inviteId, inviteeId, reason)
			.pipe(Effect.mapError(rpcFailed(userId))),
	closeInvite: (userId, inviteId, reason) =>
		users
			.getByName(userId)
			.closeInvite(inviteId, reason)
			.pipe(Effect.mapError(rpcFailed(userId))),
	friendsChanged: (userId) =>
		users
			.getByName(userId)
			.friendsChanged()
			.pipe(Effect.mapError(rpcFailed(userId))),
	presence: (userId) =>
		users
			.getByName(userId)
			.presence()
			.pipe(Effect.mapError(rpcFailed(userId))),
	checkClosable: (userId) =>
		users
			.getByName(userId)
			.checkClosable()
			.pipe(Effect.mapError(keepDomain(userId, "InMatch"))),
	closeAccount: (userId) =>
		users
			.getByName(userId)
			.closeAccount()
			.pipe(Effect.mapError(keepDomain(userId, "InMatch", "RpcFailed"))),
})

/** The Matchmaker namespace: the stubs of its objects, by key. */
export type MatchmakerBinding = { readonly getByName: (key: MmKey) => MatchmakerRpc }

/**
 * The Worker's Matchmaker namespace, found by its binding name. The User object cannot `yield* Matchmaker`, even with
 * the class declared apart from `.make()` and all three layers provided to the Worker: `User.make` then requires the
 * `Matchmaker` tag, `Matchmaker.make` requires the `User` tag, and layers cannot form a cycle. With the type error cast
 * away, `alchemy dev` fails at plan time with "Service not found: Matchmaker", thrown from `Layer.effect(tag, make(impl))`
 * in `@alchemy.run/cloudflare` `Workers/DurableObject.ts`. The Matchmaker layer still registers the binding, so the
 * namespace is in the environment at runtime. At plan time there is nothing to call yet, and `getByName` only runs at
 * runtime.
 * shortcut: this uses the internal `resolveDurableObjectNamespace` (`alchemy/Workers/DurableObject`) and
 * `Cloudflare.makeRpcStub`, as pinned by alchemy 2.0.0-beta.88. Replace it when alchemy offers a binding that needs
 * no layer, or a way to build layers that refer to each other.
 */
export const matchmakerBinding = Effect.gen(function* () {
	const ns = yield* resolveDurableObjectNamespace<cf.DurableObjectNamespace>("Matchmaker")
	return {
		getByName: (key) => {
			if (ns === undefined) {
				throw new Error("The Matchmaker can only be called at runtime")
			}
			// The bridge of the same bundle strips the trace context, as it does for a stub of `yield* Matchmaker`.
			return Cloudflare.makeRpcStub<MatchmakerRpc>(ns.getByName(key), {
				traceContext: true,
				renew: () => ns.getByName(key),
			})
		},
	} satisfies MatchmakerBinding
})

/** The Matchmaker namespace as the User object uses it. The Matchmaker is addressed by name, and the name is its key. */
export const matchmakerNs = (matchmakers: MatchmakerBinding): MatchmakerNs["Service"] => ({
	join: (key, userId) =>
		matchmakers
			.getByName(key)
			.join(userId)
			.pipe(Effect.mapError(rpcFailed(key))),
	leave: (key, userId) =>
		matchmakers
			.getByName(key)
			.leave(userId)
			.pipe(Effect.mapError(rpcFailed(key))),
})
