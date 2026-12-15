import { Api } from "@damdaman/protocol"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { submitRating } from "../domain/rating.ts"
import { onlyD1, unavailableAs } from "./respond.ts"
import { checkOrigin } from "./socket.ts"
const rate = (appOrigin: string) =>
	Effect.fn("http.rate")(
		function* (payload: Api.RatingPayload) {
			const { userId } = yield* Api.CurrentSession
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			yield* submitRating(userId, payload)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.fail(new Api.BadOrigin()),
					AlreadyRated: () => Effect.fail(new Api.AlreadyRated()),
					D1Failed: unavailableAs("D1Failed", Api.D1Failed),
				}),
			),
	)

export const ratingGroup = (appOrigin: string) =>
	HttpApiBuilder.group(Api.DamdamanApi, "rating", (handlers) =>
		handlers.handle("submit", ({ payload }) => rate(appOrigin)(payload)),
	)
