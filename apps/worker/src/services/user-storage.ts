import { InviteId, InviteIn, InviteOut, RoomId } from "@damdaman/protocol"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { InternalStatus } from "../domain/user-status.ts"
import { StorageFailed } from "./room-storage.ts"
import type { Profile } from "./profiles.ts"

/** The `status` key. `roomId` is set while `in_match`. `inviteId` is for the invite handlers. */
export const StoredStatus = Schema.Struct({
	status: InternalStatus,
	roomId: Schema.optionalKey(RoomId),
	inviteId: Schema.optionalKey(InviteId),
})
export type StoredStatus = typeof StoredStatus.Type

const InviteStatus = Schema.Literals(["pending", "accepted", "declined", "expired", "cancelled"])

/** An entry of `invitesOut`: the `InviteOut` the lobby shows, and the invite's own status. */
export const InviteOutRow = Schema.Struct({ ...InviteOut.fields, status: InviteStatus })
export type InviteOutRow = typeof InviteOutRow.Type

const StoredProfile = Schema.Struct({
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
})

const Invites = Schema.Array(InviteIn)
const InvitesOut = Schema.Array(InviteOutRow)

/**
 * The User object's key-value storage, one typed accessor for each key ("User storage"). Every read decodes with a
 * schema, and a value that does not decode dies. Every method fails with `StorageFailed` only, and callers let that die.
 * Production runs it on `ctx.storage` (`objects/user.ts`); tests run it on a Map.
 * shortcut: `invitesIn`, `invitesOut` and `deadlines` have no writers yet (the invite issue adds them), so only
 * the two reads the lobby needs exist.
 */
export class UserStorage extends Context.Service<
	UserStorage,
	{
		/** `idle` for a user that was never written. */
		readonly status: Effect.Effect<StoredStatus, StorageFailed>
		readonly setStatus: (status: StoredStatus) => Effect.Effect<void, StorageFailed>
		readonly invitesIn: Effect.Effect<ReadonlyArray<InviteIn>, StorageFailed>
		readonly invitesOut: Effect.Effect<ReadonlyArray<InviteOutRow>, StorageFailed>
		readonly profile: Effect.Effect<Option.Option<Profile>, StorageFailed>
		readonly setProfile: (profile: Profile) => Effect.Effect<void, StorageFailed>
	}
>()("UserStorage") {}

/** What the key-value storage holds: JSON-shaped values, which every key's schema encodes to. */
export type StoredValue =
	| string
	| number
	| boolean
	| null
	| ReadonlyArray<StoredValue>
	| { readonly [key: string]: StoredValue }

/** The two calls a key-value storage needs to give the User object. `ctx.storage` has both. */
export interface Kv {
	readonly get: (key: string) => Promise<StoredValue | undefined>
	readonly put: (key: string, value: StoredValue) => Promise<void>
}

const attempt = <A>(use: () => Promise<A>) =>
	Effect.tryPromise({
		try: use,
		catch: (error) => new StorageFailed({ message: String(error) }),
	})

export const layerKv = (kv: Kv) => {
	const read = <A, I>(key: string, schema: Schema.Codec<A, I>) =>
		attempt(() => kv.get(key)).pipe(
			Effect.flatMap((value) =>
				// Our own data: a value that does not decode is a bug, so die.
				value === undefined
					? Effect.succeedNone
					: Schema.decodeUnknownEffect(schema)(value).pipe(Effect.orDie, Effect.asSome),
			),
		)
	const write = <A, I extends StoredValue>(key: string, schema: Schema.Codec<A, I>, value: A) =>
		attempt(() => kv.put(key, Schema.encodeSync(schema)(value)))
	return Layer.succeed(UserStorage, {
		status: read("status", StoredStatus).pipe(
			Effect.map(Option.getOrElse((): StoredStatus => ({ status: "idle" }))),
		),
		setStatus: (status) => write("status", StoredStatus, status),
		invitesIn: read("invitesIn", Invites).pipe(Effect.map(Option.getOrElse(() => []))),
		invitesOut: read("invitesOut", InvitesOut).pipe(Effect.map(Option.getOrElse(() => []))),
		profile: read("profile", StoredProfile),
		setProfile: (profile) => write("profile", StoredProfile, profile),
	})
}
