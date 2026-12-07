import type { InviteClosedReason, InviteIn, MatchSetup, Mode, UserStatus } from "@damdaman/protocol"
import type { OpenResult } from "../lobby/api"
import type { LobbyNotice, LobbyState } from "../lobby/store"
import { m } from "../paraglide/messages.js"
import { PRESET_LABELS } from "../presets"

/** `mine` is true for the invite this player sent, false for one sent to them. */
export const closedMessage = (reason: InviteClosedReason, mine: boolean): string => {
	if (mine) {
		switch (reason) {
			case "declined":
				return m.lobby_closed_mine_declined()
			case "expired":
				return m.lobby_closed_mine_expired()
			case "cancelled":
				return m.lobby_closed_mine_cancelled()
			case "busy":
				return m.lobby_closed_mine_busy()
			case "accepted_elsewhere":
				return m.lobby_closed_mine_accepted_elsewhere()
		}
	}
	switch (reason) {
		case "declined":
			return m.lobby_closed_theirs_declined()
		case "expired":
			return m.lobby_closed_theirs_expired()
		case "cancelled":
			return m.lobby_closed_theirs_cancelled()
		case "busy":
			return m.lobby_closed_theirs_busy()
		case "accepted_elsewhere":
			return m.lobby_closed_theirs_accepted_elsewhere()
	}
}

/** What opening an invite link says, or null when there is nothing to say (the invite card shows up by itself). */
export const openMessage = (result: OpenResult): string | null => {
	switch (result.kind) {
		case "delivered":
			return null
		case "taken":
			return m.lobby_open_taken()
		case "self":
			return m.lobby_open_self()
		case "signedOut":
			return m.lobby_open_signed_out()
		case "unavailable":
			return m.lobby_open_unavailable()
		case "closed":
			switch (result.reason) {
				case "declined":
					return m.lobby_open_declined()
				case "expired":
					return m.lobby_open_expired()
				case "cancelled":
					return m.lobby_open_cancelled()
				// On this path `busy` is about the opener, and the closed invite stays closed for every later open.
				case "busy":
					return m.lobby_open_busy()
				case "accepted_elsewhere":
					return m.lobby_open_accepted_elsewhere()
			}
	}
}

/** The server's own text is for logs, so each tag gets a message written for the player. */
export const errorMessage = (tag: string): string => {
	switch (tag) {
		case "StatusConflict":
			return m.lobby_error_status_conflict()
		case "RpcFailed":
			return m.lobby_error_rpc_failed()
		case "RateLimited":
			return m.lobby_error_rate_limited()
		case "ParseError":
			return m.lobby_error_parse()
		default:
			return m.lobby_error_unknown()
	}
}

export const noticeMessage = (notice: LobbyNotice): string =>
	notice.kind === "closed" ? closedMessage(notice.reason, notice.mine) : errorMessage(notice.tag)

/** Plain text for a lobby socket that is not live. */
export const connectionMessage = (connection: LobbyState["connection"]): string | null => {
	switch (connection) {
		case "live":
			return null
		case "connecting":
			return m.lobby_connecting()
		case "closed":
			return m.lobby_connection_closed()
		case "limited":
			return m.lobby_connection_limited()
	}
}

/** "Klasik, 16 stones". */
export const rulesLabel = (preset: MatchSetup["preset"], mode: Mode): string =>
	`${PRESET_LABELS[preset]()}, ${m.stones_count({ count: mode })}`

/** "Klasik, 16 stones". */
export const setupLabel = (setup: MatchSetup): string => rulesLabel(setup.preset, setup.rules.mode)

/** What a screen reader says for a new invite: "Sekar invites you, Klasik, 16 stones". */
export const inviteAnnouncement = (invite: InviteIn): string =>
	`${m.invite_invites_you({ name: invite.from.name })}, ${setupLabel(invite.setup)}`

/** What each button may do. Joining the queue works from `idle` or `invited`, sending an invite only from `idle`. `accepting` is true after Accept, until the server answers. */
export const can = (
	status: UserStatus,
	connection: LobbyState["connection"],
	accepting: boolean = false,
) => {
	const live = connection === "live"
	return {
		queue: live && !accepting && (status === "idle" || status === "invited"),
		invite: live && !accepting && status === "idle",
		answer: live && !accepting && status === "invited",
		// A frame sent on a dead socket is dropped without a word, so Leave and Cancel wait for a live one.
		live,
	}
}

/** Whole seconds left, never below 0. */
export const secondsLeft = (expiresAt: number, now: number): number =>
	Math.max(0, Math.ceil((expiresAt - now) / 1000))

/** "9:41" from 581, "42s" from 42. */
export const formatLeft = (seconds: number): string =>
	seconds < 60
		? `${seconds}s`
		: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

/** Up to two capital letters for an avatar. */
export const initials = (name: string): string =>
	name
		.split(/\s+/)
		.filter((word) => word !== "")
		.slice(0, 2)
		.map((word) => word.slice(0, 1).toUpperCase())
		.join("") || "?"
