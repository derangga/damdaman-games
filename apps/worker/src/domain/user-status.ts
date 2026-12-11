import { UserStatus } from "@damdaman/protocol"
import type { Api } from "@damdaman/protocol"
import { Result, Schema } from "effect"

/** `accepting` is internal: the client sees it as `invited`. */
export const InternalStatus = Schema.Literals([...UserStatus.literals, "accepting"])
export type InternalStatus = typeof InternalStatus.Type

export class StatusConflict extends Schema.TaggedError<StatusConflict>()("StatusConflict", {
	current: InternalStatus,
	wanted: InternalStatus,
}) {}

export class InMatch extends Schema.TaggedError<InMatch>()("InMatch", {
	current: InternalStatus,
}) {}

type Arrow = { readonly from: ReadonlyArray<InternalStatus>; readonly to: InternalStatus }

export const ARROWS = {
	joinQueue: { from: ["idle", "invited"], to: "queued" },
	leaveQueue: { from: ["queued"], to: "idle" },
	claim: { from: ["queued"], to: "in_match" },
	unclaim: { from: ["in_match"], to: "queued" },
	createInvite: { from: ["idle"], to: "inviting" },
	inviteClosed: { from: ["inviting"], to: "idle" },
	inviteAccepted: { from: ["inviting"], to: "in_match" },
	receiveInvite: { from: ["idle", "invited"], to: "invited" },
	declineInvites: { from: ["invited"], to: "idle" },
	acceptInvite: { from: ["invited"], to: "accepting" },
	inviterConfirms: { from: ["accepting"], to: "in_match" },
	inviteGone: { from: ["accepting"], to: "idle" },
	// A failed call does not come here: the user stays `accepting`.
	inviteGoneKeep: { from: ["accepting"], to: "invited" },
	release: { from: ["in_match"], to: "idle" },
} satisfies Record<string, Arrow>

export type StatusEvent = keyof typeof ARROWS

export const transition = (
	current: InternalStatus,
	event: StatusEvent,
): Result.Result<InternalStatus, StatusConflict> => {
	const arrow: Arrow = ARROWS[event]
	return arrow.from.includes(current)
		? Result.succeed(arrow.to)
		: Result.fail(new StatusConflict({ current, wanted: arrow.to }))
}

export const clientStatus = (status: InternalStatus): UserStatus =>
	status === "accepting" ? "invited" : status

export const presenceOf = (status: InternalStatus, hasSockets: boolean): Api.PresenceInfo => {
	if (!hasSockets) {
		return { presence: "offline", invitable: false }
	}
	return {
		presence: status === "in_match" ? "in_match" : "online",
		invitable: status === "idle" || status === "invited",
	}
}
