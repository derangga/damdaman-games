import { ServerMsg } from "@damdaman/protocol"
import type { Seat } from "@damdaman/protocol"
import { Context, Schema } from "effect"
import type { Effect, Option } from "effect"
import type * as HttpServerResponse from "effect/http/HttpServerResponse"

export type Socket = { readonly ws: object }

export const encodeServerMsg = Schema.encodeSync(Schema.fromJsonString(ServerMsg))

/** Production keeps the seat as a hibernation tag, so nothing lives only in memory. */
export class Sockets extends Context.Service<
	Sockets,
	{
		readonly upgrade: (seat: Option.Option<Seat>) => Effect.Effect<{
			readonly response: HttpServerResponse.HttpServerResponse
			readonly socket: Socket
		}>
		readonly bySeat: (seat: Seat) => Effect.Effect<ReadonlyArray<Socket>>
		readonly all: Effect.Effect<ReadonlyArray<Socket>>
		readonly seatOf: (socket: Socket) => Effect.Effect<Option.Option<Seat>>
		readonly send: (socket: Socket, msg: ServerMsg) => Effect.Effect<void>
		readonly close: (socket: Socket, code: number, reason: string) => Effect.Effect<void>
	}
>()("Sockets") {}
