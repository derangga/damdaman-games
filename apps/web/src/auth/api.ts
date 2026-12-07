import { RoomId, UserId } from "@damdaman/protocol"
import { Option, Schema } from "effect"

const Me = Schema.Struct({
	userId: UserId,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
	/** How the player signed in. Null for a dev user, who has no account. */
	provider: Schema.NullOr(Schema.Literals(["google", "github"])),
})
export type Me = typeof Me.Type

const DevMatch = Schema.Struct({ roomId: RoomId })

// Both decode the body's text, so a body that is not JSON is a failed decode and not a thrown error.
const decodeMe = Schema.decodeUnknownOption(Schema.fromJsonString(Me))
const decodeDevMatch = Schema.decodeUnknownOption(Schema.fromJsonString(DevMatch))

/** The signed-in user. A 401 or a body that does not decode counts as signed out. */
export const fetchMe = async (): Promise<Me | null> => {
	const response = await fetch("/api/me")
	if (!response.ok) {
		return null
	}
	return Option.getOrNull(decodeMe(await response.text()))
}

/** Local dev only: the Worker has no `/auth/dev` route on a deployed stage. A network error counts as failed. */
export const devSignIn = async (name: string): Promise<boolean> => {
	try {
		return (
			await fetch("/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			})
		).ok
	} catch {
		return false
	}
}

/** Local dev only, like `devSignIn`: a room with the signed-in user on seat A and `opponent` on seat B. Null when it fails, network errors included. */
export const startDevMatch = async (opponent: string): Promise<RoomId | null> => {
	try {
		const response = await fetch("/api/dev/match", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ opponent }),
		})
		if (!response.ok) {
			return null
		}
		return Option.getOrNull(decodeDevMatch(await response.text()))?.roomId ?? null
	} catch {
		return null
	}
}

/** Ends the session. True only on the Worker's 204. A network error or any other status leaves the player signed in. */
export const logout = async (): Promise<boolean> => {
	try {
		return (await fetch("/auth/logout", { method: "POST" })).status === 204
	} catch {
		return false
	}
}
