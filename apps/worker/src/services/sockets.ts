import { ServerMsg } from "@damdaman/protocol"
import type { Seat } from "@damdaman/protocol"
import { Context, Schema } from "effect"
import type { Effect, Option } from "effect"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"

/** What the Room holds of a socket. Production keeps the native WebSocket in `ws`; tests keep a fake. */
export type Socket = { readonly ws: object }

/** The text a socket carries: the message, encoded with the protocol schema. */
export const encodeServerMsg = (msg: ServerMsg) => JSON.stringify(Schema.encodeSync(ServerMsg)(msg))

/**
 * The Room's sockets. Production runs it on the Hibernation API (`sockets-do.ts`): `acceptWebSocket` with the seat as the
 * tag, and `getWebSockets(tag)`, so nothing lives only in memory. Tests run a fake that records what was sent.
 */
export class Sockets extends Context.Service<
	Sockets,
	{
		/** Accepts an upgrade. The socket carries the seat as its tag, or no tag for a user with no seat. */
		readonly upgrade: (seat: Option.Option<Seat>) => Effect.Effect<{
			readonly response: HttpServerResponse.HttpServerResponse
			readonly socket: Socket
		}>
		readonly bySeat: (seat: Seat) => Effect.Effect<ReadonlyArray<Socket>>
		readonly seatOf: (socket: Socket) => Effect.Effect<Option.Option<Seat>>
		readonly send: (socket: Socket, msg: ServerMsg) => Effect.Effect<void>
		readonly close: (socket: Socket, code: number, reason: string) => Effect.Effect<void>
	}
>()("Sockets") {}
