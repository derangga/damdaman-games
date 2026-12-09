import { UserStatus } from "@damdaman/protocol"
import type { Api } from "@damdaman/protocol"
import { Result, Schema } from "effect"

/** The status the User object stores. `accepting` is internal: the client sees it as `invited`. */
export const InternalStatus = Schema.Literals([...UserStatus.literals, "accepting"])
export type InternalStatus = typeof InternalStatus.Type

/** An event that has no arrow in "User status" from the current status. `wanted` is where the event would have led. */
export class StatusConflict extends Schema.TaggedError<StatusConflict>()("StatusConflict", {
	current: InternalStatus,
	wanted: InternalStatus,
}) {}

/** The account cannot be deleted: the user is `in_match`, or `accepting` an invite that may start one. */
export class InMatch extends Schema.TaggedError<InMatch>()("InMatch", {
	current: InternalStatus,
}) {}

type Arrow = { readonly from: ReadonlyArray<InternalStatus>; readonly to: InternalStatus }

/** One entry for each arrow of the "User status" diagram. An event in a status that is not in `from` is refused. */
export const ARROWS = {
	joinQueue: { from: ["idle", "invited"], to: "queued" },
	leaveQueue: { from: ["queued"], to: "idle" },
	claim: { from: ["queued"], to: "in_match" },
	// The Matchmaker gives a claimed user back when the opponent's claim failed. Only for the room it claimed for.
	unclaim: { from: ["in_match"], to: "queued" },
	createInvite: { from: ["idle"], to: "inviting" },
	inviteClosed: { from: ["inviting"], to: "idle" },
	inviteAccepted: { from: ["inviting"], to: "in_match" },
	// `invited` is in `from` too: a user who holds an invite can receive another one.
	receiveInvite: { from: ["idle", "invited"], to: "invited" },
	declineInvites: { from: ["invited"], to: "idle" },
	acceptInvite: { from: ["invited"], to: "accepting" },
	inviterConfirms: { from: ["accepting"], to: "in_match" },
	inviteGone: { from: ["accepting"], to: "idle" },
	// The inviter answered `InviteClosed` (or `closeInvite` said so), and the user holds another invite. A failed call does not come here: the user stays `accepting`.
	inviteGoneKeep: { from: ["accepting"], to: "invited" },
	release: { from: ["in_match"], to: "idle" },
} satisfies Record<string, Arrow>

export type StatusEvent = keyof typeof ARROWS

/**
 * The status after the event, or `StatusConflict`. Pure: the caller reads the current status and writes the next one.
 * The Matchmaker and invite handlers reuse it, so the table lives only here.
 */
export const transition = (
	current: InternalStatus,
	event: StatusEvent,
): Result.Result<InternalStatus, StatusConflict> => {
	const arrow: Arrow = ARROWS[event]
	return arrow.from.includes(current)
		? Result.succeed(arrow.to)
		: Result.fail(new StatusConflict({ current, wanted: arrow.to }))
}

/** What `lobby:status` shows. */
export const clientStatus = (status: InternalStatus): UserStatus =>
	status === "accepting" ? "invited" : status

/**
 * "Friends and presence": `offline` with no open socket, `in_match` for that status, `online` otherwise. Only an online
 * `idle` or `invited` player can take an invite now: `queued`, `inviting` and `accepting` show as online but busy, and
 * an `idle` player with no socket cannot answer.
 */
export const presenceOf = (status: InternalStatus, hasSockets: boolean): Api.PresenceInfo => {
	if (!hasSockets) {
		return { presence: "offline", invitable: false }
	}
	return {
		presence: status === "in_match" ? "in_match" : "online",
		invitable: status === "idle" || status === "invited",
	}
}
