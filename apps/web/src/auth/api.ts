import { UserId } from "@damdaman/protocol"
import type { Api, RoomId, Username } from "@damdaman/protocol"
import { Effect, Schema } from "effect"
import { runApi, runDevApi } from "../net/api"
import { markSignedIn } from "./hint"

export type Me = Api.Me

/**
 * The signed-in user. Any failure, a 401 included, counts as signed out. A success marks the sign-in hint. A null
 * leaves it, because null is also offline.
 */
export const fetchMe = (): Promise<Me | null> =>
	runApi((client) =>
		client.auth.me().pipe(
			Effect.tap(() => Effect.sync(markSignedIn)),
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed(null),
				D1Failed: () => Effect.succeed(null),
				HttpClientError: () => Effect.succeed(null),
				SchemaError: () => Effect.succeed(null),
			}),
		),
	)

/** Local dev only: the Worker has no `/auth/dev` route on a deployed stage. Any failure counts as failed. */
export const devSignIn = (name: string): Promise<boolean> =>
	runDevApi((client) =>
		client.dev.signIn({ payload: { name } }).pipe(
			Effect.as(true),
			Effect.catchTags({
				D1Failed: () => Effect.succeed(false),
				HttpClientError: () => Effect.succeed(false),
				SchemaError: () => Effect.succeed(false),
			}),
		),
	)

/** Local dev only, like `devSignIn`: a room with the signed-in user on seat A and `opponent` on seat B. Null when it fails, an `opponent` that is no user id included. */
export const startDevMatch = (opponent: string): Promise<RoomId | null> =>
	runDevApi((client) =>
		Schema.decodeUnknownEffect(UserId)(opponent).pipe(
			Effect.flatMap((id) => client.dev.match({ payload: { opponent: id } })),
			Effect.map(({ roomId }) => roomId),
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed(null),
				D1Failed: () => Effect.succeed(null),
				RoomUnavailable: () => Effect.succeed(null),
				HttpClientError: () => Effect.succeed(null),
				SchemaError: () => Effect.succeed(null),
			}),
		),
	)

/** Ends the session. True once the Worker answers. Any failure leaves the player signed in. */
export const logout = (): Promise<boolean> =>
	runApi((client) =>
		client.auth.logout().pipe(
			Effect.as(true),
			Effect.catchTags({
				D1Failed: () => Effect.succeed(false),
				HttpClientError: () => Effect.succeed(false),
				SchemaError: () => Effect.succeed(false),
			}),
		),
	)

/** Deletes the account. `in_match` means finish or leave the match first. Any other failure is `failed`, and may leave the player signed out. */
export const deleteAccount = (): Promise<"deleted" | "in_match" | "failed"> =>
	runApi((client) =>
		client.auth.deleteMe().pipe(
			Effect.as("deleted" as const),
			Effect.catchTags({
				InMatch: () => Effect.succeed("in_match" as const),
				NotSignedIn: () => Effect.succeed("failed" as const),
				BadOrigin: () => Effect.succeed("failed" as const),
				D1Failed: () => Effect.succeed("failed" as const),
				UserUnavailable: () => Effect.succeed("failed" as const),
				HttpClientError: () => Effect.succeed("failed" as const),
				SchemaError: () => Effect.succeed("failed" as const),
			}),
		),
	)

/** Saves the username. `taken` is the server's `UsernameTaken`, which the field shows. Any other failure is `failed`. */
export const setUsername = (username: Username): Promise<"saved" | "taken" | "failed"> =>
	runApi((client) =>
		client.auth.setUsername({ payload: { username } }).pipe(
			Effect.as("saved" as const),
			Effect.catchTags({
				UsernameTaken: () => Effect.succeed("taken" as const),
				NotSignedIn: () => Effect.succeed("failed" as const),
				BadOrigin: () => Effect.succeed("failed" as const),
				D1Failed: () => Effect.succeed("failed" as const),
				HttpClientError: () => Effect.succeed("failed" as const),
				SchemaError: () => Effect.succeed("failed" as const),
			}),
		),
	)

/** An exact username search. The card with the caller's relation to it, or null for nobody; `rate_limited` or `failed` when the Worker could not answer. */
export const searchUser = (
	username: string,
): Promise<Api.SearchHit | null | "rate_limited" | "failed"> =>
	runApi((client) =>
		client.users.search({ query: { username } }).pipe(
			Effect.catchTags({
				RateLimited: () => Effect.succeed("rate_limited" as const),
				NotSignedIn: () => Effect.succeed("failed" as const),
				D1Failed: () => Effect.succeed("failed" as const),
				HttpClientError: () => Effect.succeed("failed" as const),
				SchemaError: () => Effect.succeed("failed" as const),
			}),
		),
	)

// A module flag, not the URL: a reload must not show the notice again.
let accountDeleted = false

/** Landing shows its "account deleted" notice once, after Settings calls this. */
export const markAccountDeleted = (): void => {
	accountDeleted = true
}

/** True once after `markAccountDeleted`, then false until it is called again. */
export const takeAccountDeleted = (): boolean => {
	const was = accountDeleted
	accountDeleted = false
	return was
}
