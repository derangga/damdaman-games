import { RoomId, UserId } from "@damdaman/protocol"
import { Option, Schema } from "effect"

const Me = Schema.Struct({
	userId: UserId,
	name: Schema.String,
	avatarUrl: Schema.NullOr(Schema.String),
})
export type Me = typeof Me.Type

const DevMatch = Schema.Struct({ roomId: RoomId })

/** The signed-in user. A 401 or a body that does not decode counts as signed out. */
export const fetchMe = async (): Promise<Me | null> => {
	const response = await fetch("/api/me")
	if (!response.ok) {
		return null
	}
	return Option.getOrNull(Schema.decodeUnknownOption(Me)(await response.json()))
}

/** Local dev only: the Worker has no `/auth/dev` route on a deployed stage. */
export const devSignIn = async (name: string): Promise<boolean> =>
	(
		await fetch("/auth/dev", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name }),
		})
	).ok

/** Local dev only, like `devSignIn`: a room with the signed-in user on seat A and `opponent` on seat B. Null when it fails. */
export const startDevMatch = async (opponent: string): Promise<RoomId | null> => {
	const response = await fetch("/api/dev/match", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ opponent }),
	})
	if (!response.ok) {
		return null
	}
	return (
		Option.getOrNull(Schema.decodeUnknownOption(DevMatch)(await response.json()))?.roomId ?? null
	)
}
