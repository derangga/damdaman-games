// The server is the authority: a second socket for a seat replaces the first (close code 4001).
// This only stops two tabs of one player from fighting over the seat.
import { RoomId } from "@damdaman/protocol"
import { Schema } from "effect"

export type Claim = "checking" | "mine" | "other"

/** Another tab or an old build can post here, so each message is decoded. */
export const Message = Schema.Struct({
	type: Schema.Literals(["hello", "here", "take"]),
	room: RoomId,
	tab: Schema.String,
})
export type Message = typeof Message.Type

export const channelName = "damdaman-match"

/** Long enough for another tab to answer, short because a free room waits this long to connect. */
export const claimWaitMs = 150

type Me = { readonly room: RoomId; readonly tab: string }

export type Step = { readonly claim: Claim; readonly reply: Message["type"] | null }

export const receive = (claim: Claim, me: Me, message: Message): Step => {
	if (message.room !== me.room || message.tab === me.tab) {
		return { claim, reply: null }
	}
	switch (message.type) {
		case "hello":
			if (claim === "mine") {
				return { claim, reply: "here" }
			}
			// Two tabs checking at once: the lower id plays, so they never both connect.
			return { claim: claim === "checking" && message.tab < me.tab ? "other" : claim, reply: null }
		case "here":
			return { claim: claim === "checking" ? "other" : claim, reply: null }
		case "take":
			return { claim: "other", reply: null }
	}
}

export const waited = (claim: Claim): Claim => (claim === "checking" ? "mine" : claim)
