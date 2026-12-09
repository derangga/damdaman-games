import type { UserId } from "@damdaman/protocol"
import { Context, Effect, Layer } from "effect"
import { relationOf } from "../domain/friends.ts"
import { Db } from "./db.ts"
import type { D1Failed } from "./db.ts"

/** "Invite a friend": are the two players friends? Production reads the `friendships` row; tests read a list. */
export class Friends extends Context.Service<
	Friends,
	{ readonly areFriends: (a: UserId, b: UserId) => Effect.Effect<boolean, D1Failed> }
>()("Friends") {}

export const layerDb = Layer.effect(
	Friends,
	Effect.gen(function* () {
		const db = yield* Db
		return {
			areFriends: (a, b) =>
				relationOf(a, b).pipe(
					Effect.map((relation) => relation === "friends"),
					Effect.provideService(Db, db),
				),
		}
	}),
)
