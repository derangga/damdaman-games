import { customRules, presetRules } from "@damdaman/engine"
import { InviteClosedReason, InviteId, UserId } from "@damdaman/protocol"
import type { InviteIn, MatchSetup } from "@damdaman/protocol"
import { Effect, Equal, Schema } from "effect"
import type { InviteOutRow } from "../services/user-storage.ts"

/** The invite is not open any more. `reason` is what closed it, or `expired` for an invite the object does not know. */
export class InviteClosed extends Schema.TaggedError<InviteClosed>()("InviteClosed", {
	inviteId: InviteId,
	reason: InviteClosedReason,
}) {}

/** The opener of an invite link is its own inviter. */
export class InvalidTarget extends Schema.TaggedError<InvalidTarget>()("InvalidTarget", {
	userId: UserId,
}) {}

/** Someone else already opened this invite link. */
export class InviteTaken extends Schema.TaggedError<InviteTaken>()("InviteTaken", {
	inviteId: InviteId,
}) {}

/** The user cannot take an invite now: they are not `idle` or `invited`. */
export class Busy extends Schema.TaggedError<Busy>()("Busy", { userId: UserId }) {}

/** The setup in `invite:send` does not fit its mode. The sender hears it as a bad message. */
export class BadSetup extends Schema.TaggedError<BadSetup>()("BadSetup", {}) {}

/** An invite link nobody opens expires after 10 minutes. */
export const INVITE_OPEN_MS = 10 * 60_000
/** Once someone opens the link, the invite has 60 seconds for that player to answer. */
export const INVITE_ANSWER_MS = 60_000
/** A user who is `accepting` asks the inviter again this often, until the inviter answers. */
export const ACCEPT_RETRY_MS = 10_000
/** A closed invite, or a copy that nobody answered, is dropped from the lists this long after its `expiresAt`. */
const PRUNE_AFTER_MS = 60 * 60_000

/**
 * The rules must be what the setup's preset gives for its mode, or for `custom` what `customRules` makes of them: the
 * engine's own helpers say what a mode allows, so a hand-built setup cannot ask for a promotion row the board lacks.
 */
export const checkSetup = (setup: MatchSetup) => {
	const expected =
		setup.preset === "custom"
			? customRules(setup.rules)
			: presetRules(setup.preset, setup.rules.mode)
	return Equal.equals(expected, setup.rules) ? Effect.void : Effect.fail(new BadSetup())
}

/** The `InviteStatus` of an invite that closed with this reason. */
export const statusOf = (reason: InviteClosedReason): InviteOutRow["status"] => {
	switch (reason) {
		case "expired":
			return "expired"
		case "declined":
		case "accepted_elsewhere":
			return "declined"
		case "cancelled":
		case "busy":
			return "cancelled"
	}
}

/** What `lobby:status` and the answers say about a row that is not pending: how it closed. An accepted invite has no reason. */
export const reasonOf = (row: InviteOutRow): InviteClosedReason => row.reason ?? "expired"

/** "Closed invites are removed after 1 hour." The row keeps no close time, so the hour counts from `expiresAt`, which is never before the close. */
export const pruneOut = (now: number, rows: ReadonlyArray<InviteOutRow>) =>
	rows.filter((row) => row.status === "pending" || now <= row.expiresAt + PRUNE_AFTER_MS)

/** A copy that is still held an hour after its `expiresAt` lost its `closeInvite` for good, and nobody will answer it. */
export const pruneIn = (now: number, rows: ReadonlyArray<InviteIn>) =>
	rows.filter((row) => now <= row.expiresAt + PRUNE_AFTER_MS)
