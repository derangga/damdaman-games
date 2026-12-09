import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { ServerMsg } from "@damdaman/protocol"
import type { NativeDurableObjectState } from "alchemy/Workers/Workerd/DurableObjectState"
import { Effect, Option } from "effect"
import { Sockets } from "../src/services/sockets.ts"
import { layerDurableObject } from "../src/services/sockets-do.ts"

/** A native socket as workerd treats it: after `close()` it is still listed, and `send` throws. */
const nativeSocket = (readyState: 1 | 2) => {
	const sent: Array<string> = []
	return {
		readyState,
		sent,
		send: (data: string) => {
			if (readyState !== 1) {
				throw new TypeError("Can't call WebSocket send() after close().")
			}
			sent.push(data)
		},
	}
}

describe("Sockets on the Hibernation API", () => {
	test("a closing socket is not listed, and a send to it does nothing", async () => {
		const closing = nativeSocket(2)
		const open = nativeSocket(1)
		const state = { getWebSockets: () => [closing, open] }
		const msg = ServerMsg.cases.error.make({ tag: "ParseError", message: "x" })
		const listed = await Effect.runPromise(
			Effect.gen(function* () {
				const sockets = yield* Sockets
				const bySeat = yield* sockets.bySeat("A")
				yield* sockets.send({ ws: closing }, msg)
				yield* Effect.forEach(bySeat, (socket) => sockets.send(socket, msg))
				return bySeat
			}).pipe(
				// Only `getWebSockets` is used here.
				Effect.provide(layerDurableObject(state as unknown as NativeDurableObjectState)),
			),
		)
		expect(listed).toHaveLength(1)
		expect(open.sent).toHaveLength(1)
		expect(closing.sent).toEqual([])
	})

	test("all lists every open socket, whatever its tag, and bySeat only the seat's", async () => {
		const closing = nativeSocket(2)
		const lobby = nativeSocket(1)
		const seated = nativeSocket(1)
		const tags = new Map<unknown, string>([[seated, "A"]])
		const state = {
			getWebSockets: (tag?: string) =>
				[closing, lobby, seated].filter((ws) => tag === undefined || tags.get(ws) === tag),
		}
		const [all, seatA] = await Effect.runPromise(
			Effect.gen(function* () {
				const sockets = yield* Sockets
				return [yield* sockets.all, yield* sockets.bySeat("A")] as const
			}).pipe(Effect.provide(layerDurableObject(state as unknown as NativeDurableObjectState))),
		)
		expect(all.map((socket) => socket.ws)).toEqual([lobby, seated])
		expect(seatA.map((socket) => socket.ws)).toEqual([seated])
	})

	describe("upgrade", () => {
		// bun has neither workerd global, so each test stands in for them.
		const globals: Record<string, unknown> = globalThis
		const saved = { pair: globals.WebSocketPair, rrp: globals.WebSocketRequestResponsePair }
		beforeEach(() => {
			globals.WebSocketPair = class {
				constructor() {
					return [{}, {}]
				}
			}
			globals.WebSocketRequestResponsePair = class {
				constructor(
					readonly request: string,
					readonly response: string,
				) {}
			}
		})
		afterEach(() => {
			globals.WebSocketPair = saved.pair
			globals.WebSocketRequestResponsePair = saved.rrp
		})

		test("answers a heartbeat ping with pong before it accepts the socket", async () => {
			const calls: Array<unknown> = []
			const state = {
				setWebSocketAutoResponse: (pair: { request: string; response: string }) => calls.push(pair),
				acceptWebSocket: () => calls.push("accept"),
			}
			await Effect.runPromise(
				Effect.gen(function* () {
					const sockets = yield* Sockets
					yield* sockets.upgrade(Option.none())
				}).pipe(Effect.provide(layerDurableObject(state as unknown as NativeDurableObjectState))),
			)
			expect(calls).toEqual([{ request: "ping", response: "pong" }, "accept"])
		})
	})
})
