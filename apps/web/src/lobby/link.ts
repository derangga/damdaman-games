import { InviteId, UserId } from "@damdaman/protocol"
import { Option, Schema } from "effect"

export type InviteLink = { readonly from: UserId; readonly inviteId: InviteId }

/** `${origin}/i/${from}/${inviteId}` */
export const inviteUrl = (origin: string, link: InviteLink): string =>
	`${origin}/i/${link.from}/${link.inviteId}`

const decodeUserId = Schema.decodeUnknownOption(UserId)
const decodeInviteId = Schema.decodeUnknownOption(InviteId)

/**
 * The link in a path like `/i/us_.../iv_...`, decoded with the protocol schemas; null for anything else.
 * Nothing but this exact same-origin shape gets through, so a kept path can never send the player elsewhere.
 */
export const parseInvitePath = (path: string): InviteLink | null => {
	const [empty, prefix, from, inviteId, ...rest] = path.split("/")
	if (empty !== "" || prefix !== "i" || rest.length > 0) {
		return null
	}
	return Option.match(
		Option.all({ from: decodeUserId(from), inviteId: decodeInviteId(inviteId) }),
		{
			onNone: () => null,
			onSome: (link) => link,
		},
	)
}

const KEY = "damdaman:pendingInvite"

/** Keeps an invite path across sign-in (sessionStorage). Only a valid `/i/<UserId>/<InviteId>` path is kept. */
export const savePendingInvite = (path: string): void => {
	if (parseInvitePath(path) === null) {
		return
	}
	try {
		sessionStorage.setItem(KEY, path)
	} catch {
		// Private mode can refuse storage. The player opens the link again after signing in.
	}
}

/** Reads and clears the kept invite path. */
export const takePendingInvite = (): InviteLink | null => {
	try {
		const path = sessionStorage.getItem(KEY)
		sessionStorage.removeItem(KEY)
		return path === null ? null : parseInvitePath(path)
	} catch {
		return null
	}
}
