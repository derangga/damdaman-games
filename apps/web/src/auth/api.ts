import { UserId } from "@damdaman/protocol"
import type { Api, RoomId, Username } from "@damdaman/protocol"
import { Effect, Schema } from "effect"
import { runApi, runDevApi } from "../net/api"
import { markSignedIn } from "./hint"

export type Me = Api.Me

/** Null also means offline, so only a success touches the sign-in hint. */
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

/** Local dev only: a deployed Worker has no `/auth/dev` route. */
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

/** A `failed` delete may still have signed the player out. */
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

export const markAccountDeleted = (): void => {
	accountDeleted = true
}

export const takeAccountDeleted = (): boolean => {
	const was = accountDeleted
	accountDeleted = false
	return was
}
