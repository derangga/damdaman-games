import { Context, Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api"
import { OpenInvite } from "./client"
import { HistoryCursor, HistoryFilter, HistoryPage, HistoryTotals } from "./history"
import { RoomId, UserId, Username } from "./ids"
import type { SessionToken } from "./ids"
import { InviteClosedReason } from "./setup"

/**
 * The HTTP API, shared by the Worker (which implements it) and the web client (which is derived from it). An error
 * travels as its encoded tagged struct, `{ "_tag": "InviteClosed", "reason": ... }`, with the status on its class.
 * The OAuth redirects, the socket upgrades and `/api/health` are not part of it.
 */

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()(
	"NotSignedIn",
	{},
	{ httpApiStatus: 401 },
) {}

export class BadOrigin extends Schema.TaggedError<BadOrigin>()(
	"BadOrigin",
	{},
	{ httpApiStatus: 403 },
) {}

export class InviteClosed extends Schema.TaggedError<InviteClosed>()(
	"InviteClosed",
	{ reason: InviteClosedReason },
	{ httpApiStatus: 404 },
) {}

/** The opener of an invite link is its own inviter. */
export class InvalidTarget extends Schema.TaggedError<InvalidTarget>()(
	"InvalidTarget",
	{},
	{ httpApiStatus: 400 },
) {}

export class InviteTaken extends Schema.TaggedError<InviteTaken>()(
	"InviteTaken",
	{},
	{ httpApiStatus: 409 },
) {}

/** Another player has this username. */
export class UsernameTaken extends Schema.TaggedError<UsernameTaken>()(
	"UsernameTaken",
	{},
	{ httpApiStatus: 409 },
) {}

/** The key used up its allowance for the period. Only the user search says so over HTTP. */
export class RateLimited extends Schema.TaggedError<RateLimited>()(
	"RateLimited",
	{},
	{ httpApiStatus: 429 },
) {}

/** The player a friends request names does not exist, or is the caller; or there is no request to accept. */
export class NotFound extends Schema.TaggedError<NotFound>()(
	"NotFound",
	{},
	{ httpApiStatus: 404 },
) {}

/** The two players are friends already. */
export class AlreadyFriends extends Schema.TaggedError<AlreadyFriends>()(
	"AlreadyFriends",
	{},
	{ httpApiStatus: 409 },
) {}

/** The friend list (200) or the outgoing requests (50) of the sender, or the friend list of either side of an accept, is full. */
export class FriendLimit extends Schema.TaggedError<FriendLimit>()(
	"FriendLimit",
	{},
	{ httpApiStatus: 409 },
) {}

/** The stats of a player who is not the caller's friend. */
export class NotFriends extends Schema.TaggedError<NotFriends>()(
	"NotFriends",
	{},
	{ httpApiStatus: 403 },
) {}

/** The player is in a match, or about to start one, so the account cannot be deleted yet. */
export class InMatch extends Schema.TaggedError<InMatch>()("InMatch", {}, { httpApiStatus: 409 }) {}

export class D1Failed extends Schema.TaggedError<D1Failed>()(
	"D1Failed",
	{},
	{ httpApiStatus: 503 },
) {}

export class UserUnavailable extends Schema.TaggedError<UserUnavailable>()(
	"UserUnavailable",
	{},
	{ httpApiStatus: 503 },
) {}

export class RoomUnavailable extends Schema.TaggedError<RoomUnavailable>()(
	"RoomUnavailable",
	{},
	{ httpApiStatus: 502 },
) {}

/** The session of the request. `extended` is true when this request moved its expiry, so the cookie must be sent again. */
export class CurrentSession extends Context.Service<
	CurrentSession,
	{ readonly userId: UserId; readonly token: SessionToken; readonly extended: boolean }
>()("CurrentSession") {}

/**
 * Reads the session cookie and provides `CurrentSession`, or answers `NotSignedIn` (or `D1Failed` when the lookup cannot reach D1). No `HttpApiSecurity` scheme:
 * the cookie's name depends on the stage (`__Host-session` or `session`), and the Worker's implementation knows it.
 */
export class Session extends HttpApiMiddleware.Service<Session, { provides: CurrentSession }>()(
	"Session",
	{ error: [NotSignedIn, D1Failed] },
) {}

export const Me = Schema.Struct({
	userId: UserId,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	/** How the player signed in. Null for a dev user, who has no account. */
	provider: Schema.NullOr(Schema.Literals(["google", "github"])),
	/** Null only for a user who has not signed in since usernames began: the next sign-in fills it. */
	username: Schema.NullOr(Username),
})
export type Me = typeof Me.Type

/** How the caller stands with another player: no row, a request the caller sent, one the caller got, or friends. */
export const Relation = Schema.Literals(["none", "outgoing", "incoming", "friends"])
export type Relation = typeof Relation.Type

/** Another player, as a list or a search shows them. */
export const UserCard = Schema.Struct({
	userId: UserId,
	name: Schema.String,
	username: Username,
	avatarUrl: Schema.NullOr(Schema.String),
})
export type UserCard = typeof UserCard.Type

/** A user of the friend lists: the same card. */
export const FriendCard = UserCard
export type FriendCard = typeof FriendCard.Type

/** What a search finds: the card and the caller's relation to it. */
export const SearchHit = Schema.Struct({ ...UserCard.fields, relation: Relation })
export type SearchHit = typeof SearchHit.Type

/** Whether a player has a lobby tab open, and whether it is in a match. */
export const Presence = Schema.Literals(["online", "in_match", "offline"])
export type Presence = typeof Presence.Type

/** What the User object tells about itself. `invitable` is true only for an online player who is not busy (`idle` or `invited`). */
export const PresenceInfo = Schema.Struct({ presence: Presence, invitable: Schema.Boolean })
export type PresenceInfo = typeof PresenceInfo.Type

/** A friend with presence. Only the friends carry it, not the requests. */
export const FriendWithPresence = Schema.Struct({ ...FriendCard.fields, ...PresenceInfo.fields })
export type FriendWithPresence = typeof FriendWithPresence.Type

/** The caller's friends (with presence), the requests the caller got, and the requests the caller sent. */
export const FriendsList = Schema.Struct({
	friends: Schema.Array(FriendWithPresence),
	incoming: Schema.Array(FriendCard),
	outgoing: Schema.Array(FriendCard),
})
export type FriendsList = typeof FriendsList.Type

/** A friend's record, and the caller's record against that friend. Aborted matches are in neither. */
export const FriendStats = Schema.Struct({ overall: HistoryTotals, headToHead: HistoryTotals })
export type FriendStats = typeof FriendStats.Type

export const AuthGroup = HttpApiGroup.make("auth").add(
	HttpApiEndpoint.get("me", "/api/me", { success: Me, error: D1Failed }).middleware(Session),
	/** Always 204, so signing out twice is fine. */
	HttpApiEndpoint.post("logout", "/auth/logout", { error: D1Failed }),
	/** Sets the username. 204. A format that is not `Username` is 400 from the payload decode. */
	HttpApiEndpoint.patch("setUsername", "/api/me/username", {
		payload: Schema.Struct({ username: Username }),
		error: [BadOrigin, UsernameTaken, D1Failed],
	}).middleware(Session),
	/** Deletes the signed-in player's account and ends every session. 204 with the cookie expired. */
	HttpApiEndpoint.delete("deleteMe", "/api/me", {
		error: [BadOrigin, InMatch, D1Failed, UserUnavailable],
	}).middleware(Session),
)

export const HistoryGroup = HttpApiGroup.make("history")
	.add(
		HttpApiEndpoint.get("list", "/api/history", {
			query: {
				cursor: Schema.optional(HistoryCursor),
				outcome: Schema.optional(HistoryFilter),
			},
			success: HistoryPage,
			error: D1Failed,
		}),
	)
	.middleware(Session)

export const InvitesGroup = HttpApiGroup.make("invites")
	.add(
		HttpApiEndpoint.post("open", "/api/invites/open", {
			payload: OpenInvite,
			error: [BadOrigin, InviteClosed, InvalidTarget, InviteTaken, D1Failed, UserUnavailable],
		}),
	)
	.middleware(Session)

export const UsersGroup = HttpApiGroup.make("users")
	.add(
		/** Exact match, any case. Null for no match, the caller, a user with no username and a query that is not a `Username`. */
		HttpApiEndpoint.get("search", "/api/users/search", {
			query: { username: Schema.String },
			success: Schema.NullOr(SearchHit),
			error: [RateLimited, D1Failed],
		}),
	)
	.middleware(Session)

const UserParam = { userId: UserId }

export const FriendsGroup = HttpApiGroup.make("friends")
	.add(
		HttpApiEndpoint.get("list", "/api/friends", { success: FriendsList, error: D1Failed }),
		/**
		 * 204. A request the caller already sent is a no-op. A request from that player is accepted instead. A player with no
		 * `users` row, and the caller, are `NotFound`. Counts against the search limit.
		 */
		HttpApiEndpoint.post("sendRequest", "/api/friends/requests", {
			payload: Schema.Struct({ userId: UserId }),
			error: [BadOrigin, NotFound, AlreadyFriends, FriendLimit, RateLimited, D1Failed],
		}),
		/** 204. `NotFound` when that player sent no request. */
		HttpApiEndpoint.post("acceptRequest", "/api/friends/requests/:userId/accept", {
			params: UserParam,
			error: [BadOrigin, NotFound, FriendLimit, D1Failed],
		}),
		/** Declines a request the caller got, or cancels one the caller sent. 204, also when there is none. A friend stays. */
		HttpApiEndpoint.delete("deleteRequest", "/api/friends/requests/:userId", {
			params: UserParam,
			error: [BadOrigin, D1Failed],
		}),
		/** 204, also when they are not friends. A pending request stays. */
		HttpApiEndpoint.delete("removeFriend", "/api/friends/:userId", {
			params: UserParam,
			error: [BadOrigin, D1Failed],
		}),
		HttpApiEndpoint.get("stats", "/api/friends/:userId/stats", {
			params: UserParam,
			success: FriendStats,
			error: [NotFriends, D1Failed],
		}),
	)
	.middleware(Session)

export const DamdamanApi = HttpApi.make("damdaman").add(
	AuthGroup,
	HistoryGroup,
	InvitesGroup,
	UsersGroup,
	FriendsGroup,
)

export const DevSignIn = Schema.Struct({
	name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
})

/** Local dev only. A separate API, so a deployed Worker has none of its routes and answers 404. */
export const DevApi = HttpApi.make("damdaman-dev").add(
	HttpApiGroup.make("dev").add(
		HttpApiEndpoint.post("signIn", "/auth/dev", {
			payload: DevSignIn,
			success: Schema.Struct({ userId: UserId, name: Schema.String }),
			error: D1Failed,
		}),
		HttpApiEndpoint.post("match", "/api/dev/match", {
			payload: Schema.Struct({ opponent: UserId }),
			success: Schema.Struct({ roomId: RoomId }),
			error: [D1Failed, RoomUnavailable],
		}).middleware(Session),
	),
)
