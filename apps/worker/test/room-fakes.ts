import { Database } from "bun:sqlite"
import { presetRules } from "@damdaman/engine"
import { ServerMsg, type MatchSetup, type RoomId, type Seat, type UserId } from "@damdaman/protocol"
import { Clock, Effect, Layer, Option, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { makeRoom } from "../src/domain/room.ts"
import { D1Failed } from "../src/services/db.ts"
import { Profiles, type Profile } from "../src/services/profiles.ts"
import { RoomNs, RpcFailed } from "../src/services/room-ns.ts"
import { layerSql, type Seats, type SqlRunner } from "../src/services/room-storage.ts"
import { encodeServerMsg, Sockets, type Socket } from "../src/services/sockets.ts"

const id = <T extends string>(prefix: string, letter: string) =>
	`${prefix}${letter.repeat(26)}` as T

export const roomId = id<RoomId>("rm_", "a")
export const alice = id<UserId>("us_", "a")
export const budi = id<UserId>("us_", "b")
export const carol = id<UserId>("us_", "c")
export const seats: Seats = { A: alice, B: budi }
export const setup: MatchSetup = { rules: presetRules("klasik", 16), preset: "klasik" }

/** `RoomStorage`'s SQLite on bun:sqlite in memory. Keep the returned `runner` to build a second Room over the same storage. */
export const memoryRoomSql = () => {
	const sqlite = new Database(":memory:")
	const runner: SqlRunner = {
		exec: (sql, params = []) => sqlite.query(sql).all(...params) as Record<string, unknown>[],
		transaction: (run) => sqlite.transaction(run)(),
	}
	return { sqlite, runner }
}

export type FakeWs = {
	readonly n: number
	readonly seat: Option.Option<Seat>
	readonly sent: string[]
	closed: { readonly code: number; readonly reason: string } | null
}
export type FakeSocket = { readonly ws: FakeWs }

/** `Sockets` that records what is sent and how each socket closed. Sent text is the real wire encoding. */
export const fakeSockets = () => {
	const all: FakeSocket[] = []
	const open = (seat: Seat) =>
		all.filter((s) => s.ws.closed === null && Option.getOrNull(s.ws.seat) === seat)
	const layer = Layer.succeed(Sockets, {
		upgrade: (seat) =>
			Effect.sync(() => {
				const socket: FakeSocket = { ws: { n: all.length, seat, sent: [], closed: null } }
				all.push(socket)
				return { response: HttpServerResponse.empty({ status: 101 }), socket }
			}),
		bySeat: (seat) => Effect.sync(() => open(seat)),
		seatOf: (socket: Socket) => Effect.sync(() => (socket as FakeSocket).ws.seat),
		send: (socket, msg) =>
			Effect.sync(() => void (socket as FakeSocket).ws.sent.push(encodeServerMsg(msg))),
		close: (socket, code, reason) =>
			Effect.sync(() => {
				;(socket as FakeSocket).ws.closed = { code, reason }
			}),
	})
	return { all, layer }
}

/** What a client reads off a socket. */
export const messages = (socket: FakeSocket) =>
	socket.ws.sent.map((text) => Schema.decodeUnknownSync(Schema.fromJsonString(ServerMsg))(text))

/** `Profiles` from a map. The first `failFirst` loads fail like D1 would. */
export const memoryProfiles = (
	users: Readonly<Record<string, Profile>>,
	options: { failFirst?: number; during?: () => Promise<unknown> } = {},
) => {
	let failures = options.failFirst ?? 0
	const loads: UserId[] = []
	const layer = Layer.succeed(Profiles, {
		// `during` runs while the load waits, like the events a Durable Object handles during a D1 call.
		load: (userId) =>
			Effect.suspend(() => {
				loads.push(userId)
				const profile = users[userId]
				return failures-- > 0 || profile === undefined
					? Effect.fail(new D1Failed({ message: "D1 is down" }))
					: Effect.succeed(profile)
			}).pipe(Effect.tap(() => (options.during ? Effect.promise(options.during) : Effect.void))),
	})
	return { layer, loads }
}

/** A clock a test moves by hand. */
export const testClock = (start: number) => {
	let now = start
	const service: Clock.Clock = {
		currentTimeMillisUnsafe: () => now,
		currentTimeMillis: Effect.sync(() => now),
		currentTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
		currentTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
		monotonicTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
		monotonicTimeNanos: Effect.sync(() => BigInt(now) * 1_000_000n),
		sleep: () => Effect.void,
	}
	return {
		service,
		get now() {
			return now
		},
		advance: (ms: number) => void (now += ms),
	}
}

const names: Record<string, Profile> = {
	[alice]: { name: "Alice", avatarUrl: null },
	[budi]: { name: "Budi", avatarUrl: "https://example.com/budi.png" },
}

/**
 * One Room over in-memory services. `build()` is the object's constructor, so calling it again over the same
 * SQLite is a wake from hibernation. Sockets and clock outlive the build, like the runtime's do.
 */
export const roomHarness = (
	options: { failProfiles?: number; duringProfileLoad?: () => Promise<unknown> } = {},
) => {
	const sql = memoryRoomSql()
	const sockets = fakeSockets()
	const profiles = memoryProfiles(names, {
		failFirst: options.failProfiles,
		during: options.duringProfileLoad,
	})
	const clock = testClock(1_700_000_000_000)
	const services = Layer.mergeAll(layerSql(sql.runner), sockets.layer, profiles.layer)
	const run = <A, E>(effect: Effect.Effect<A, E>) =>
		Effect.runPromise(effect.pipe(Effect.provideService(Clock.Clock, clock.service)))
	const build = async () => {
		const room = await run(makeRoom({ roomId, turnSeconds: 30 }).pipe(Effect.provide(services)))
		return {
			init: (s = setup, seatsOf = seats, first: Seat = "A") => run(room.init(s, seatsOf, first)),
			/** Opens a socket for the user and returns it. */
			connect: async (userId: UserId) => {
				const before = sockets.all.length
				await run(
					room.fetch.pipe(
						Effect.provideService(
							HttpServerRequest.HttpServerRequest,
							HttpServerRequest.fromWeb(
								new Request("http://room/ws/room", { headers: { "x-user-id": userId } }),
							),
						),
					),
				)
				return sockets.all[before] as FakeSocket
			},
			send: (socket: FakeSocket, data: unknown) =>
				run(
					room.webSocketMessage(
						socket,
						typeof data === "string" || data instanceof ArrayBuffer ? data : JSON.stringify(data),
					),
				),
		}
	}
	return { ...sql, sockets, profiles, clock, build }
}

/**
 * `RoomNs` that records the room id and the `x-user-id` of each `fetch`, and the arguments of each `init`.
 * `fetch` answers 200. The first `failFirst` calls of either kind fail with `RpcFailed`.
 */
export const fakeRoomNs = (options: { failFirst?: number } = {}) => {
	let failures = options.failFirst ?? 0
	const calls: { roomId: RoomId; userId: string | undefined }[] = []
	const inits: { roomId: RoomId; setup: MatchSetup; seats: Seats; firstSeat: Seat }[] = []
	const down = (roomId: RoomId) =>
		failures-- > 0
			? Effect.fail(new RpcFailed({ roomId, message: "the Room did not answer" }))
			: undefined
	const layer = Layer.succeed(RoomNs, {
		fetch: (roomId, request) =>
			Effect.suspend(() => {
				calls.push({ roomId, userId: request.headers["x-user-id"] })
				return down(roomId) ?? Effect.succeed(HttpServerResponse.text("room"))
			}),
		init: (roomId, setup, seats, firstSeat) =>
			Effect.suspend(() => {
				inits.push({ roomId, setup, seats, firstSeat })
				return down(roomId) ?? Effect.void
			}),
	})
	return { calls, inits, layer }
}
