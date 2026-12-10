import {
	InviteClosedReason,
	InviteId,
	InviteIn,
	InviteOut,
	Mode,
	PlayerCard,
	PresetName,
	RoomId,
	Seat,
	UserId,
} from "@damdaman/protocol"
import type { DurableObjectStorage } from "@cloudflare/workers-types"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { InternalStatus } from "../domain/user-status.ts"
import { StorageFailed } from "./room-storage.ts"
import type { Profile } from "./profiles.ts"

/**
 * The `status` key. `queue` is the Matchmaker the user waits on, kept from `queued` through the claim so that
 * `unclaim` can put the user back. `roomId` is set while `in_match`, and `opponent` once `notifyMatch` has told the
 * user, so a lobby socket that opens later still learns the match. `claimedAt` (epoch milliseconds) is set by the claim:
 * a claim that no `notifyMatch` follows is stale after 30 seconds, and the User alarm expires it. `inviteId` names the
 * invite that `inviting` waits on, or the one that `accepting` asks the inviter about. `accepting` also keeps `inviter`
 * and `retryAt` (epoch milliseconds): the alarm asks the inviter again at `retryAt`, until the inviter answers.
 */
export const StoredStatus = Schema.Struct({
	status: InternalStatus,
	queue: Schema.optionalKey(Schema.Struct({ mode: Mode, preset: PresetName })),
	roomId: Schema.optionalKey(RoomId),
	opponent: Schema.optionalKey(PlayerCard),
	claimedAt: Schema.optionalKey(Schema.Int),
	inviteId: Schema.optionalKey(InviteId),
	inviter: Schema.optionalKey(UserId),
	retryAt: Schema.optionalKey(Schema.Int),
})
export type StoredStatus = typeof StoredStatus.Type

const InviteStatus = Schema.Literals(["pending", "accepted", "declined", "expired", "cancelled"])

/**
 * An entry of `invitesOut`: the `InviteOut` the lobby shows, and the invite's own status. `reason` is set when the
 * invite closes (an accepted one has none). `match` is set when it is accepted: the room and the seat that moves first,
 * so a repeated `acceptInvite` gives the same answer and calls `Room.init` with the same arguments.
 */
export const InviteOutRow = Schema.Struct({
	...InviteOut.fields,
	status: InviteStatus,
	reason: Schema.optionalKey(InviteClosedReason),
	match: Schema.optionalKey(Schema.Struct({ roomId: RoomId, firstSeat: Seat })),
})
export type InviteOutRow = typeof InviteOutRow.Type

/** The time an invite expires. The User alarm is set to the earliest of these. */
export const Deadline = Schema.Struct({ inviteId: InviteId, at: Schema.Int })
export type Deadline = typeof Deadline.Type

const StoredProfile = Schema.Struct({
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
})

const Invites = Schema.Array(InviteIn)
const InvitesOut = Schema.Array(InviteOutRow)
const Deadlines = Schema.Array(Deadline)
/** `invitesOut` as storage may hold it: a link invite, from before invites went to friends, can have `to: null`. */
const StoredInvitesOut = Schema.Array(
	Schema.Struct({ ...InviteOutRow.fields, to: Schema.NullOr(PlayerCard) }),
)

/**
 * The User object's key-value storage, one typed accessor for each key ("User storage"). Every read decodes with a
 * schema, and a value that does not decode dies. Every method fails with `StorageFailed` only, and callers let that die.
 * Production runs it on `ctx.storage` (`objects/user.ts`); tests run it on a Map.
 */
export class UserStorage extends Context.Service<
	UserStorage,
	{
		/** `idle` for a user that was never written, or one still `inviting` on an old link invite. */
		readonly status: Effect.Effect<StoredStatus, StorageFailed>
		readonly setStatus: (status: StoredStatus) => Effect.Effect<void, StorageFailed>
		readonly invitesIn: Effect.Effect<ReadonlyArray<InviteIn>, StorageFailed>
		readonly setInvitesIn: (invites: ReadonlyArray<InviteIn>) => Effect.Effect<void, StorageFailed>
		readonly invitesOut: Effect.Effect<ReadonlyArray<InviteOutRow>, StorageFailed>
		readonly setInvitesOut: (
			invites: ReadonlyArray<InviteOutRow>,
		) => Effect.Effect<void, StorageFailed>
		readonly deadlines: Effect.Effect<ReadonlyArray<Deadline>, StorageFailed>
		readonly setDeadlines: (
			deadlines: ReadonlyArray<Deadline>,
		) => Effect.Effect<void, StorageFailed>
		readonly profile: Effect.Effect<Option.Option<Profile>, StorageFailed>
		readonly setProfile: (profile: Profile) => Effect.Effect<void, StorageFailed>
		/** Every key: account deletion. */
		readonly clear: Effect.Effect<void, StorageFailed>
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

/** The calls a key-value storage needs to give the User object. `ctx.storage` has all of them. */
export interface Kv {
	readonly get: (key: string) => Promise<StoredValue | undefined>
	readonly put: (key: string, value: StoredValue) => Promise<void>
	readonly deleteAll: () => Promise<void>
}

const attempt = <A>(use: () => Promise<A>) =>
	Effect.tryPromise({
		try: use,
		catch: (error) => new StorageFailed({ message: String(error) }),
	})

/** `ctx.storage` as the key-value storage `Kv` asks for. The User and the Matchmaker objects both run on it. */
export const kvOfStorage = (
	storage: Pick<DurableObjectStorage, "get" | "put" | "deleteAll">,
): Kv => ({
	get: (key) => storage.get(key),
	put: (key, value) => storage.put(key, value),
	deleteAll: () => storage.deleteAll(),
})

/** Typed reads and writes of one key on a key-value storage. The Matchmaker's `QueueStorage` uses them too. */
export const kvAccess = (kv: Kv) => ({
	read: <A, I>(key: string, schema: Schema.Codec<A, I>) =>
		attempt(() => kv.get(key)).pipe(
			Effect.flatMap((value) =>
				// Our own data: a value that does not decode is a bug, so die.
				value === undefined
					? Effect.succeedNone
					: Schema.decodeUnknownEffect(schema)(value).pipe(Effect.orDie, Effect.asSome),
			),
		),
	write: <A, I extends StoredValue>(key: string, schema: Schema.Codec<A, I>, value: A) =>
		attempt(() => kv.put(key, Schema.encodeSync(schema)(value))),
})

export const layerKv = (kv: Kv) => {
	const { read, write } = kvAccess(kv)
	const storedStatus = read("status", StoredStatus).pipe(
		Effect.map(Option.getOrElse((): StoredStatus => ({ status: "idle" }))),
	)
	const storedInvitesOut = read("invitesOut", StoredInvitesOut).pipe(
		Effect.map(Option.getOrElse((): typeof StoredInvitesOut.Type => [])),
	)
	return Layer.succeed(UserStorage, {
		// A user still `inviting` on a link invite reads as `idle`: nothing can answer or cancel that invite now.
		status: Effect.gen(function* () {
			const stored = yield* storedStatus
			if (stored.status !== "inviting") {
				return stored
			}
			const waitsOnLinkInvite = (yield* storedInvitesOut).some(
				(row) => row.inviteId === stored.inviteId && row.to === null,
			)
			return waitsOnLinkInvite ? { status: "idle" as const } : stored
		}),
		setStatus: (status) => write("status", StoredStatus, status),
		invitesIn: read("invitesIn", Invites).pipe(Effect.map(Option.getOrElse(() => []))),
		setInvitesIn: (invites) => write("invitesIn", Invites, invites),
		invitesOut: storedInvitesOut.pipe(
			Effect.map((rows) => rows.filter((row): row is InviteOutRow => row.to !== null)),
		),
		setInvitesOut: (invites) => write("invitesOut", InvitesOut, invites),
		deadlines: read("deadlines", Deadlines).pipe(Effect.map(Option.getOrElse(() => []))),
		setDeadlines: (deadlines) => write("deadlines", Deadlines, deadlines),
		profile: read("profile", StoredProfile),
		setProfile: (profile) => write("profile", StoredProfile, profile),
		clear: attempt(() => kv.deleteAll()),
	})
}
