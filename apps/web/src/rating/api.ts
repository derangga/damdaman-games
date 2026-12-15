import type { Api } from "@damdaman/protocol"
import { Effect } from "effect"
import { runApi } from "../net/api"

export const sendRating = (payload: Api.RatingPayload): Promise<"sent" | "failed"> =>
	runApi((client) =>
		client.rating.submit({ payload }).pipe(
			Effect.as("sent" as const),
			Effect.catchTags({
				AlreadyRated: () => Effect.succeed("sent" as const),
				NotSignedIn: () => Effect.succeed("failed" as const),
				BadOrigin: () => Effect.succeed("failed" as const),
				D1Failed: () => Effect.succeed("failed" as const),
				HttpClientError: () => Effect.succeed("failed" as const),
				SchemaError: () => Effect.succeed("failed" as const),
			}),
		),
	)
