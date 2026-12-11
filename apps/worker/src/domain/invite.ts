import { customRules, presetRules } from "@damdaman/engine"
import { InviteClosedReason, InviteId, UserId } from "@damdaman/protocol"
import type { InviteIn, MatchSetup } from "@damdaman/protocol"
import { Effect, Equal, Schema } from "effect"
import type { InviteOutRow } from "../services/user-storage.ts"

export class InviteClosed extends Schema.TaggedError<InviteClosed>()("InviteClosed", {
	inviteId: InviteId,
	reason: InviteClosedReason,
}) {}

export class InviteTaken extends Schema.TaggedError<InviteTaken>()("InviteTaken", {
	inviteId: InviteId,
}) {}

export class Busy extends Schema.TaggedError<Busy>()("Busy", { userId: UserId }) {}

export class BadSetup extends Schema.TaggedError<BadSetup>()("BadSetup", {}) {}

export const ACCEPT_RETRY_MS = 10_000
const PRUNE_AFTER_MS = 60 * 60_000

/** Compares with the engine's own helpers, so a hand-built setup cannot ask for rules the board lacks. */
export const checkSetup = (setup: MatchSetup) => {
	const expected =
		setup.preset === "custom"
			? customRules(setup.rules)
			: presetRules(setup.preset, setup.rules.mode)
	return Equal.equals(expected, setup.rules) ? Effect.void : Effect.fail(new BadSetup())
}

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

export const reasonOf = (row: InviteOutRow): InviteClosedReason => row.reason ?? "expired"

/** A row keeps no close time, so the hour counts from `expiresAt`. */
export const pruneOut = (now: number, rows: ReadonlyArray<InviteOutRow>) =>
	rows.filter((row) => row.status === "pending" || now <= row.expiresAt + PRUNE_AFTER_MS)

/** A copy this old lost its `closeInvite`, and nobody will answer it. */
export const pruneIn = (now: number, rows: ReadonlyArray<InviteIn>) =>
	rows.filter((row) => now <= row.expiresAt + PRUNE_AFTER_MS)
