import type { RoomId } from "@damdaman/protocol"
import { Option, Schema } from "effect"
import { createEffect, createMemo, createSignal } from "solid-js"
import type { Accessor } from "solid-js"
import { channelName, claimWaitMs, Message, receive, waited } from "./tab-claim"
import type { Claim } from "./tab-claim"

const idle = () => undefined

export type TabClaim = { readonly claim: Accessor<Claim>; readonly takeOver: () => void }

/**
 * Whether this tab may play `room`. A local game (`null`) and a browser without `BroadcastChannel` always may.
 * `takeOver` makes this tab the player and turns the other tab into the message. The rules are in `tab-claim.ts`.
 */
export const useTabClaim = (room: () => RoomId | null): TabClaim => {
	const [stored, setStored] = createSignal<{ room: RoomId | null; claim: Claim }>({
		room: null,
		claim: "checking",
	})
	let take: () => void = idle
	const supported = () => room() !== null && "BroadcastChannel" in globalThis
	const target = createMemo(() => (supported() ? room() : null))
	createEffect(target, (room) => {
		if (room === null) {
			return
		}
		// Only breaks a tie between two tabs, so it need not be secure. `crypto.randomUUID` is missing on plain HTTP.
		const me = { room, tab: Math.random().toString(36).slice(2) }
		const channel = new BroadcastChannel(channelName)
		let claim: Claim = "checking"
		const set = (next: Claim) => {
			claim = next
			setStored({ room, claim })
		}
		const send = (type: Message["type"]) => channel.postMessage({ type, ...me })
		channel.onmessage = (event: MessageEvent<unknown>) => {
			const message = Schema.decodeUnknownOption(Message)(event.data)
			if (Option.isNone(message)) {
				return
			}
			const next = receive(claim, me, message.value)
			set(next.claim)
			if (next.reply) {
				send(next.reply)
			}
		}
		take = () => {
			set("mine")
			send("take")
		}
		send("hello")
		const timer = setTimeout(() => set(waited(claim)), claimWaitMs)
		return () => {
			clearTimeout(timer)
			channel.close()
			take = idle
		}
	})
	// A claim belongs to one room: after a rematch moves the match, the new room is checked again.
	return { claim: () => claimFor(supported(), stored(), room()), takeOver: () => take() }
}

const claimFor = (
	supported: boolean,
	stored: { room: RoomId | null; claim: Claim },
	room: RoomId | null,
): Claim => {
	if (!supported) {
		return "mine"
	}
	if (stored.room === room) {
		return stored.claim
	}
	return "checking"
}
