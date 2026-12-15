import type { Api, UserId } from "@damdaman/protocol"
import { Clock, Effect, Schema } from "effect"
import { Db } from "../services/db.ts"
import type { D1Failed } from "../services/db.ts"

export class AlreadyRated extends Schema.TaggedError<AlreadyRated>()("AlreadyRated", {}) {}

const isRatingClash = (error: D1Failed) => error.unique === "ratings.user_id"
export const submitRating = Effect.fn("rating.submitRating")(
	function* (userId: UserId, { stars, feedback }: Api.RatingPayload) {
		const db = yield* Db
		const now = yield* Clock.currentTimeMillis
		yield* db.batch([
			{
				sql: "INSERT INTO ratings (user_id, stars, feedback, created_at) VALUES (?, ?, ?, ?)",
				params: [userId, stars, feedback === "" ? null : feedback, now],
			},
		])
	},
	(effect) => effect.pipe(Effect.catchIf(isRatingClash, () => Effect.fail(new AlreadyRated()))),
)
