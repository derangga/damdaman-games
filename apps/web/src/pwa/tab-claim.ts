/**
 * Which tab of one browser plays a room. The tabs talk over `BroadcastChannel("damdaman-match")`.
 * The server stays the authority (a second socket for a seat replaces the first, close code 4001). This only
 * stops two tabs of one player from fighting over the seat.
 *
 *  - A tab that opens a room is `checking` and sends `hello`. A tab that plays it answers `here`.
 *  - No answer in `claimWaitMs` means the room is free: the tab is `mine` and connects.
 *  - `here` in time means `other`: the tab shows a message and sends no moves.
 *  - "Play here" in an `other` tab sends `take`. The tab that had the room becomes `other`.
 */
import { RoomId } from "@damdaman/protocol"
import { Schema } from "effect"

export type Claim = "checking" | "mine" | "other"

/** What a tab says on the channel. Another tab, an old build or anything else can post here, so each message is decoded. */
export const Message = Schema.Struct({
	type: Schema.Literals(["hello", "here", "take"]),
	room: RoomId,
	tab: Schema.String,
})
export type Message = typeof Message.Type

export const channelName = "damdaman-match"

/** Long enough for a tab in the same browser to answer; a free room only waits this long before it connects. */
export const claimWaitMs = 150

type Me = { readonly room: RoomId; readonly tab: string }

/** The tab's next claim, and the message to send back, if any. */
export type Step = { readonly claim: Claim; readonly reply: Message["type"] | null }

/** Messages about another room or from this tab change nothing. */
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

/** Nobody answered `hello`. */
export const waited = (claim: Claim): Claim => (claim === "checking" ? "mine" : claim)
