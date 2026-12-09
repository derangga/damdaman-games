import type * as cf from "@cloudflare/workers-types"
import { Seat } from "@damdaman/protocol"
import type { NativeDurableObjectState } from "alchemy/Workers/Workerd/DurableObjectState"
import { acceptWebSocketPair, fromWebSocket } from "alchemy/Workers/Workerd/WebSocket"
import { Effect, Layer, Option, Schema } from "effect"
import { encodeServerMsg, Sockets } from "./sockets.ts"
import type { Socket } from "./sockets.ts"

// `Socket` keeps the native socket as a plain object. In production it is the cf.WebSocket that `upgrade` stored.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const raw = (socket: Socket) => socket.ws as cf.WebSocket

// readyState of a socket that can still send. After `close()`, workerd lists the socket until the peer answers,
// and `send` on it throws.
const OPEN = 1

/**
 * `Sockets` on a Durable Object's Hibernation API. `raw` is `state.raw`. Its type is `NativeDurableObjectState`,
 * not `cf.DurableObjectState`: TypeScript never finishes comparing the two declarations.
 */
export const layerDurableObject = (native: NativeDurableObjectState) => {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion, quality/no-chained-type-assertions -- see above
	const state = native as unknown as cf.DurableObjectState
	const open = (tag?: Seat) =>
		Effect.sync(() =>
			state
				.getWebSockets(tag)
				.filter((ws) => ws.readyState === OPEN)
				.map((ws) => ({ ws })),
		)
	return Layer.succeed(Sockets, {
		upgrade: (seat) =>
			Effect.sync(() =>
				// The runtime answers a client heartbeat `ping` without waking the object or reaching `webSocketMessage`.
				state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")),
			).pipe(
				Effect.andThen(
					acceptWebSocketPair(
						{
							acceptWebSocket: (ws, tags) => Effect.sync(() => state.acceptWebSocket(ws.ws, tags)),
						},
						Option.toArray(seat),
					),
				),
				Effect.map(([response, socket]) => ({ response, socket })),
			),
		bySeat: open,
		all: open(),
		seatOf: (socket) =>
			Effect.sync(() => Option.fromNullishOr(state.getTags(raw(socket)).find(Schema.is(Seat)))),
		send: (socket, msg) =>
			Effect.suspend(() =>
				raw(socket).readyState === OPEN
					? fromWebSocket(raw(socket)).send(encodeServerMsg(msg))
					: Effect.void,
			),
		close: (socket, code, reason) => fromWebSocket(raw(socket)).close(code, reason),
	})
}
