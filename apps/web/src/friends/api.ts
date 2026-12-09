import type { Api, UserId } from "@damdaman/protocol"
import { Effect } from "effect"
import { runApi } from "../net/api"

export type FriendsResult =
	| { readonly kind: "list"; readonly list: Api.FriendsList }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

/** The answer to a write. `gone` is a request or a player that is not there (any more), `already` is a player who is a friend already. */
export type WriteResult =
	| "ok"
	| "gone"
	| "already"
	| "limit"
	| "rate_limited"
	| "signed_out"
	| "failed"

export type StatsResult =
	| { readonly kind: "stats"; readonly stats: Api.FriendStats }
	| { readonly kind: "notFriends" }
	| { readonly kind: "signedOut" }
	| { readonly kind: "unavailable" }

/** GET /api/friends. A 401 is `signedOut`, any other failure is `unavailable`. */
export const fetchFriends = (): Promise<FriendsResult> =>
	runApi((client) =>
		client.friends.list().pipe(
			Effect.map((list): FriendsResult => ({ kind: "list", list })),
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed<FriendsResult>({ kind: "signedOut" }),
				D1Failed: () => Effect.succeed<FriendsResult>({ kind: "unavailable" }),
				HttpClientError: () => Effect.succeed<FriendsResult>({ kind: "unavailable" }),
				SchemaError: () => Effect.succeed<FriendsResult>({ kind: "unavailable" }),
			}),
		),
	)

const result = (value: WriteResult) => () => Effect.succeed(value)

/** The failures every write shares. Each call adds its own on top. */
const common = {
	NotSignedIn: result("signed_out"),
	BadOrigin: result("failed"),
	D1Failed: result("failed"),
	HttpClientError: result("failed"),
	SchemaError: result("failed"),
}

/** POST /api/friends/requests. If they asked first, the Worker accepts instead. */
export const sendRequest = (userId: UserId): Promise<WriteResult> =>
	runApi((client) =>
		client.friends.sendRequest({ payload: { userId } }).pipe(
			Effect.as("ok" as const),
			Effect.catchTags({
				...common,
				NotFound: result("gone"),
				AlreadyFriends: result("already"),
				FriendLimit: result("limit"),
				RateLimited: result("rate_limited"),
			}),
		),
	)

/** POST /api/friends/requests/:userId/accept. */
export const acceptRequest = (userId: UserId): Promise<WriteResult> =>
	runApi((client) =>
		client.friends
			.acceptRequest({ params: { userId } })
			.pipe(
				Effect.as("ok" as const),
				Effect.catchTags({ ...common, NotFound: result("gone"), FriendLimit: result("limit") }),
			),
	)

/** DELETE /api/friends/requests/:userId: decline a request, or cancel one this player sent. */
export const deleteRequest = (userId: UserId): Promise<WriteResult> =>
	runApi((client) =>
		client.friends
			.deleteRequest({ params: { userId } })
			.pipe(Effect.as("ok" as const), Effect.catchTags(common)),
	)

/** DELETE /api/friends/:userId. */
export const removeFriend = (userId: UserId): Promise<WriteResult> =>
	runApi((client) =>
		client.friends
			.removeFriend({ params: { userId } })
			.pipe(Effect.as("ok" as const), Effect.catchTags(common)),
	)

/** GET /api/friends/:userId/stats. `notFriends` when the Worker says they no longer are. */
export const fetchStats = (userId: UserId): Promise<StatsResult> =>
	runApi((client) =>
		client.friends.stats({ params: { userId } }).pipe(
			Effect.map((stats): StatsResult => ({ kind: "stats", stats })),
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed<StatsResult>({ kind: "signedOut" }),
				NotFriends: () => Effect.succeed<StatsResult>({ kind: "notFriends" }),
				D1Failed: () => Effect.succeed<StatsResult>({ kind: "unavailable" }),
				HttpClientError: () => Effect.succeed<StatsResult>({ kind: "unavailable" }),
				SchemaError: () => Effect.succeed<StatsResult>({ kind: "unavailable" }),
			}),
		),
	)
