import type * as cf from "@cloudflare/workers-types"
import { Seat } from "@damdaman/protocol"
import type { NativeDurableObjectState } from "alchemy/Workers/Workerd/DurableObjectState"
import { acceptWebSocketPair, fromWebSocket } from "alchemy/Workers/Workerd/WebSocket"
import { Effect, Layer, Option, Schema } from "effect"
import { encodeServerMsg, Sockets, type Socket } from "./sockets.ts"

const raw = (socket: Socket) => socket.ws as cf.WebSocket

/**
 * `Sockets` on a Durable Object's Hibernation API. `raw` is `state.raw`. Its type is `NativeDurableObjectState`,
 * not `cf.DurableObjectState`: TypeScript never finishes comparing the two declarations.
 */
export const layerDurableObject = (native: NativeDurableObjectState) => {
	const state = native as unknown as cf.DurableObjectState
	return Layer.succeed(Sockets, {
		upgrade: (seat) =>
			acceptWebSocketPair(
				{ acceptWebSocket: (ws, tags) => Effect.sync(() => state.acceptWebSocket(ws.ws, tags)) },
				Option.toArray(seat),
			).pipe(Effect.map(([response, socket]) => ({ response, socket }))),
		bySeat: (seat) => Effect.sync(() => state.getWebSockets(seat).map((ws) => ({ ws }))),
		seatOf: (socket) =>
			Effect.sync(() => Option.fromNullishOr(state.getTags(raw(socket)).find(Schema.is(Seat)))),
		send: (socket, msg) => fromWebSocket(raw(socket)).send(encodeServerMsg(msg)),
		close: (socket, code, reason) => fromWebSocket(raw(socket)).close(code, reason),
	})
}
