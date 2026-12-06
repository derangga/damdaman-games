import type { PlayerCard, UserId } from "@damdaman/protocol"
import { Context, Effect, Layer } from "effect"
import { loadProfile } from "../domain/auth.ts"
import { Db } from "./db.ts"
import type { D1Failed } from "./db.ts"

export type Profile = { readonly name: string; readonly avatarUrl: string | null }

/** The card a player shows to an opponent. A player who is signed in and has a lobby open shows as connected. */
export const cardOf = (userId: UserId, profile: Profile): PlayerCard => ({
	userId,
	name: profile.name,
	avatarUrl: profile.avatarUrl,
	connected: true,
})

/** The name and avatar a player shows to the opponent. Production reads D1 ("Load a profile"); tests read a map. */
export class Profiles extends Context.Service<
	Profiles,
	{ readonly load: (userId: UserId) => Effect.Effect<Profile, D1Failed> }
>()("Profiles") {}

/** A player whose row is gone shows as "Deleted player", like in the history. */
const deleted: Profile = { name: "Deleted player", avatarUrl: null }

const loadOrDeleted = (userId: UserId) =>
	loadProfile(userId).pipe(Effect.catchTag("NotSignedIn", () => Effect.succeed(deleted)))

export const layerDb = Layer.effect(
	Profiles,
	Effect.gen(function* () {
		const db = yield* Db
		return { load: (userId) => loadOrDeleted(userId).pipe(Effect.provideService(Db, db)) }
	}),
)
