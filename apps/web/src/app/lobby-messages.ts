import type { InviteClosedReason, MatchSetup, UserStatus } from "@damdaman/protocol"
import type { OpenResult } from "../lobby/api"
import type { LobbyNotice, LobbyState } from "../lobby/store"

/** `mine` is true for the invite this player sent, false for one sent to them. */
export const closedMessage = (reason: InviteClosedReason, mine: boolean): string => {
	if (mine) {
		switch (reason) {
			case "declined":
				return "Your friend declined the invite. You can send a new one."
			case "expired":
				return "Your invite ran out of time. Send a new one when your friend is ready."
			case "cancelled":
				return "You cancelled your invite."
			case "busy":
				return "Your friend is in a match or the queue. Try again later."
			case "accepted_elsewhere":
				return "Your friend accepted another invite. Try again later."
		}
	}
	switch (reason) {
		case "declined":
			return "You declined the invite."
		case "expired":
			return "The invite ran out of time. Ask your friend to send a new one."
		case "cancelled":
			return "Your friend cancelled the invite."
		case "busy":
			return "The invite closed because you are in a match or the queue."
		case "accepted_elsewhere":
			return "You accepted another invite, so this one closed."
	}
}

/** What opening an invite link says, or null when there is nothing to say (the invite card shows up by itself). */
export const openMessage = (result: OpenResult): string | null => {
	switch (result.kind) {
		case "delivered":
			return null
		case "taken":
			return "This invite was opened by someone else. Ask your friend for a new link."
		case "self":
			return "This is your own invite link. Send it to a friend, and keep this page open."
		case "signedOut":
			return "You are signed out. Sign in, then open the link again."
		case "unavailable":
			return "We could not open this invite. Check your connection, then try the link again."
		case "closed":
			switch (result.reason) {
				case "declined":
					return "This invite is no longer open: it was declined."
				case "expired":
					return "This invite is no longer open: it ran out of time. Ask your friend for a new link."
				case "cancelled":
					return "This invite is no longer open: your friend cancelled it."
				// On this path `busy` is about the opener, and the closed invite stays closed for every later open.
				case "busy":
					return "This invite closed because you were in a match or the queue when you opened it. Ask your friend for a new link."
				case "accepted_elsewhere":
					return "This invite is no longer open: your friend accepted another invite."
			}
	}
}

/** The server's own text is for logs, so each tag gets a message written for the player. */
export const errorMessage = (tag: string): string => {
	switch (tag) {
		case "StatusConflict":
			return "You cannot do that right now. Finish or leave your current match, queue or invite, then try again."
		case "RpcFailed":
			return "Something went wrong on our side. Try again in a moment."
		case "RateLimited":
			return "You are sending invites too fast. Wait a minute, then try again."
		case "ParseError":
			return "The server did not understand that request. Reload the page, then try again."
		default:
			return "Something went wrong. Try again, or reload the page."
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
			return "Connecting to the lobby..."
		case "closed":
			return "The lobby connection was lost. Check your connection, then reload the page."
		case "limited":
			return "You opened too many connections. Wait a minute, then reload the page."
	}
}

const PRESET_NAMES: Record<MatchSetup["preset"], string> = {
	klasik: "Klasik",
	"wajib-makan": "Wajib makan",
	"raja-terbang": "Raja terbang",
	custom: "Custom",
}

/** "Klasik · 16 stones". */
export const setupLabel = (setup: MatchSetup): string =>
	`${PRESET_NAMES[setup.preset]} · ${setup.rules.mode} stones`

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
