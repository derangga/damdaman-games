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

// The write is done, so a failed notify is only logged. Only `other` is told: the caller's client refetches itself.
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

const writer = Effect.fn("http.friendsWriter")(function* (appOrigin: string) {
	const request = yield* HttpServerRequest.HttpServerRequest
	yield* checkOrigin(appOrigin, request.headers.origin)
	return (yield* Api.CurrentSession).userId
})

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

const PRESENCE_CONCURRENCY = 10

/** A call that hangs must not hold up the whole list. */
const PRESENCE_TIMEOUT = "2 seconds"

/** No retry, to keep the list fast: a friend whose object fails shows as offline and the list still succeeds. */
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

/** The rate limit, shared with the user search, counts before the write. */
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
