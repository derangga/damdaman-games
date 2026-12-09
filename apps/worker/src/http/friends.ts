import { Api } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import {
	acceptRequest,
	deleteRequest,
	friendStats,
	listFriends,
	removeFriend,
	sendRequest,
} from "../domain/friends.ts"
import { SearchLimiter } from "../services/rate-limit.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { onlyD1, unavailableAs } from "./respond.ts"
import { checkOrigin } from "./socket.ts"

const badOrigin = () => Effect.fail(new Api.BadOrigin())
const notFound = () => Effect.fail(new Api.NotFound())
const friendLimit = () => Effect.fail(new Api.FriendLimit())
const d1Failed = unavailableAs("D1Failed", Api.D1Failed)

/**
 * "Error policy": the write is done, so a User object that does not answer is logged and the route still succeeds.
 * `other`'s client then shows the change at its next fetch. Only `other` is told: the caller's client fetches by itself.
 */
const notifyFriendsChanged = Effect.fn("http.notifyFriendsChanged")(
	function* (other: UserId) {
		yield* retryRpc(
			UserNs.use((users) => users.friendsChanged(other)),
			{ target: other },
		)
	},
	(effect) =>
		effect.pipe(
			Effect.catchTag("RpcFailed", (error) => Effect.logWarning("friendsChanged", error)),
		),
)

/** The Origin of a write, then the session's user. */
const writer = Effect.fn("http.friendsWriter")(function* (appOrigin: string) {
	const request = yield* HttpServerRequest.HttpServerRequest
	yield* checkOrigin(appOrigin, request.headers.origin)
	return (yield* Api.CurrentSession).userId
})

/** A route that changes friendships: it tells `other` only when the write changed something. */
const write = <E, R>(
	appOrigin: string,
	other: UserId,
	run: (me: UserId) => Effect.Effect<boolean, E, R>,
) =>
	Effect.gen(function* () {
		const me = yield* writer(appOrigin)
		if (yield* run(me)) {
			yield* notifyFriendsChanged(other)
		}
	})

/** How many friends' User objects are asked for their presence at once. */
const PRESENCE_CONCURRENCY = 10

/** How long one friend's `presence()` may take. A call that hangs must not hold up the whole list. */
const PRESENCE_TIMEOUT = "2 seconds"

/**
 * "Friends and presence": one try, no retry, to keep the list fast. A friend whose object fails, dies or takes longer
 * than `PRESENCE_TIMEOUT` shows as offline and not invitable, and the list still succeeds.
 */
const presenceOfFriend = Effect.fn("http.friendPresence")(
	function* (friend: Api.FriendCard) {
		const info = yield* UserNs.use((users) => users.presence(friend.userId)).pipe(
			Effect.timeout(PRESENCE_TIMEOUT),
		)
		return { ...friend, ...info }
	},
	(effect, friend) =>
		effect.pipe(
			Effect.catchCause((cause) =>
				Effect.logWarning("presence failed", { userId: friend.userId, cause }).pipe(
					Effect.as({
						...friend,
						presence: "offline",
						invitable: false,
					} satisfies Api.FriendWithPresence),
				),
			),
		),
)

/**
 * GET /api/friends: "List friends". The friends (with presence, asked in parallel) and both kinds of request, as
 * cards. A D1 failure retries once.
 */
const list = Effect.fn("http.listFriends")(
	function* () {
		const lists = yield* listFriends((yield* Api.CurrentSession).userId)
		const friends = yield* Effect.forEach(lists.friends, presenceOfFriend, {
			concurrency: PRESENCE_CONCURRENCY,
		})
		return { ...lists, friends }
	},
	(effect) =>
		effect.pipe(Effect.retry({ times: 1, while: onlyD1 }), Effect.catchTag("D1Failed", d1Failed)),
)

/**
 * POST /api/friends/requests: "Send a request". The rate limit counts first, on the binding the search shares, then the
 * write. 204.
 */
const send = (appOrigin: string) =>
	Effect.fn("http.sendFriendRequest")(
		function* ({ userId }: { readonly userId: UserId }) {
			const me = yield* writer(appOrigin)
			yield* (yield* SearchLimiter).check(me)
			if (yield* sendRequest(me, userId)) {
				yield* notifyFriendsChanged(userId)
			}
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: badOrigin,
					NotFound: notFound,
					AlreadyFriends: () => Effect.fail(new Api.AlreadyFriends()),
					FriendLimit: friendLimit,
					RateLimited: () => Effect.fail(new Api.RateLimited()),
					D1Failed: d1Failed,
				}),
			),
	)

/** POST /api/friends/requests/:userId/accept: "Accept a request". 204. */
const accept = (appOrigin: string) =>
	Effect.fn("http.acceptFriendRequest")(
		function* ({ userId }: { readonly userId: UserId }) {
			yield* write(appOrigin, userId, (me) => acceptRequest(me, userId))
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: badOrigin,
					NotFound: notFound,
					FriendLimit: friendLimit,
					D1Failed: d1Failed,
				}),
			),
	)

/** DELETE /api/friends/requests/:userId: "Decline or cancel a request". 204, also when there is none. */
const decline = (appOrigin: string) =>
	Effect.fn("http.deleteFriendRequest")(
		function* ({ userId }: { readonly userId: UserId }) {
			yield* write(appOrigin, userId, (me) => deleteRequest(me, userId))
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({ BadOrigin: badOrigin, D1Failed: d1Failed }),
			),
	)

/** DELETE /api/friends/:userId: "Remove a friend". 204, also when they are not friends. */
const remove = (appOrigin: string) =>
	Effect.fn("http.removeFriend")(
		function* ({ userId }: { readonly userId: UserId }) {
			yield* write(appOrigin, userId, (me) => removeFriend(me, userId))
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({ BadOrigin: badOrigin, D1Failed: d1Failed }),
			),
	)

/** GET /api/friends/:userId/stats: "Friend stats". `NotFriends` 403 for anyone who is not a friend. */
const stats = Effect.fn("http.friendStats")(
	function* ({ userId }: { readonly userId: UserId }) {
		return yield* friendStats((yield* Api.CurrentSession).userId, userId)
	},
	(effect) =>
		effect.pipe(
			Effect.retry({ times: 1, while: onlyD1 }),
			Effect.catchTags({ NotFriends: () => Effect.fail(new Api.NotFriends()), D1Failed: d1Failed }),
		),
)

/** The `friends` group of `Api.DamdamanApi`. */
export const friendsGroup = (appOrigin: string) =>
	HttpApiBuilder.group(Api.DamdamanApi, "friends", (handlers) =>
		handlers
			.handle("list", () => list())
			.handle("sendRequest", ({ payload }) => send(appOrigin)(payload))
			.handle("acceptRequest", ({ params }) => accept(appOrigin)(params))
			.handle("deleteRequest", ({ params }) => decline(appOrigin)(params))
			.handle("removeFriend", ({ params }) => remove(appOrigin)(params))
			.handle("stats", ({ params }) => stats(params)),
	)
