import type { Api, ComputerLevel, Title } from "@damdaman/protocol"
import { Effect } from "effect"
import { meCache } from "../auth/cache"
import { runApi } from "../net/api"
import { titlesCache } from "./cache"

/** Null is any failure: the screen offers a retry. */
export const fetchTitles = (): Promise<Api.Titles | null> =>
	runApi((client) =>
		client.titles.list().pipe(
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed(null),
				D1Failed: () => Effect.succeed(null),
				HttpClientError: () => Effect.succeed(null),
				SchemaError: () => Effect.succeed(null),
			}),
		),
	)

export const wearTitle = (title: Title | null): Promise<"worn" | "failed"> =>
	runApi((client) =>
		client.titles.wear({ payload: { title } }).pipe(
			Effect.tap(() =>
				Effect.sync(() => {
					meCache.wear(title)
					titlesCache.wear(title)
				}),
			),
			Effect.as("worn" as const),
			Effect.catchTags({
				TitleLocked: () => Effect.succeed("failed" as const),
				NotSignedIn: () => Effect.succeed("failed" as const),
				BadOrigin: () => Effect.succeed("failed" as const),
				D1Failed: () => Effect.succeed("failed" as const),
				HttpClientError: () => Effect.succeed("failed" as const),
				SchemaError: () => Effect.succeed("failed" as const),
			}),
		),
	)

/** The titles this win unlocked, or null when the win did not reach the server. */
export const beatComputer = (level: ComputerLevel): Promise<ReadonlyArray<Title> | null> =>
	runApi((client) =>
		client.titles.beatComputer({ payload: { level } }).pipe(
			Effect.map(({ unlocked }) => unlocked),
			Effect.catchTags({
				NotSignedIn: () => Effect.succeed(null),
				BadOrigin: () => Effect.succeed(null),
				D1Failed: () => Effect.succeed(null),
				HttpClientError: () => Effect.succeed(null),
				SchemaError: () => Effect.succeed(null),
			}),
		),
	)
