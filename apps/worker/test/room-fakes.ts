import { Database } from "bun:sqlite"
import { presetRules } from "@damdaman/engine"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { MatchSetup, RoomId, Seat, UserId } from "@damdaman/protocol"
import { Clock, Effect, Layer, ManagedRuntime, Option, Schema } from "effect"
import { Digest } from "effect/crypto"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as TestClock from "effect/testing/TestClock"
import { layerRoom, RoomMethods } from "../src/domain/room.ts"
import { D1Failed } from "../src/services/db.ts"
import { layerHistoryDb } from "../src/services/history.ts"
import { Profiles } from "../src/services/profiles.ts"
import type { Profile } from "../src/services/profiles.ts"
import { RoomNs, RpcFailed } from "../src/services/room-ns.ts"
import { layerSql } from "../src/services/room-storage.ts"
import type { Seats, SqlRunner } from "../src/services/room-storage.ts"
import { encodeServerMsg, Sockets } from "../src/services/sockets.ts"
import type { Socket } from "../src/services/sockets.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeAlarm, fakeUserNs } from "./user-fakes.ts"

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
		exec: (sql, params = []) =>
			sqlite
				.query<Record<string, ArrayBuffer | string | number | null>, Array<string | number | null>>(
					sql,
				)
				.all(...params),
		transaction: (run) => sqlite.transaction(run)(),
		// The real `deleteAll` empties the object's SQLite, tables included.
		deleteAll: () => {
			sqlite
				.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
				.all()
				.forEach(({ name }) => sqlite.run(`DROP TABLE ${name}`))
			return Promise.resolve()
		},
	}
	return { sqlite, runner }
}

export type FakeWs = {
	readonly n: number
	readonly seat: Option.Option<Seat>
	readonly sent: Array<string>
	closed: { readonly code: number; readonly reason: string } | null
}
export type FakeSocket = { readonly ws: FakeWs }

/** `Sockets` that records what is sent and how each socket closed. Sent text is the real wire encoding. */
export const fakeSockets = () => {
	const all: Array<FakeSocket> = []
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
		all: Effect.sync(() => all.filter((s) => s.ws.closed === null)),
		seatOf: (socket: Socket) => Effect.sync(() => (socket as FakeSocket).ws.seat),
		send: (socket, msg) =>
			Effect.sync(() => {
				const { ws } = socket as FakeSocket
				if (ws.closed === null) {
					ws.sent.push(encodeServerMsg(msg))
				}
			}),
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
	const loads: Array<UserId> = []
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

/** Effect's `TestClock`, which a test moves by hand, in a runtime that starts it at `start`. */
export const testClock = (start: number) => {
	const runtime = ManagedRuntime.make(
		Layer.effectDiscard(TestClock.setTime(start)).pipe(Layer.provideMerge(TestClock.layer())),
	)
	return {
		runtime,
		// Readable only after the runtime's first `runPromise`, because building it is async.
		get now() {
			return runtime.runSync(Clock.currentTimeMillis)
		},
		advance: (ms: number) => runtime.runPromise(TestClock.adjust(ms)),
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
const encodeClient = Schema.encodeSync(Schema.fromJsonString(ClientMsg))

export const roomHarness = (
	options: {
		failProfiles?: number
		/** The first this many D1 writes of the match history fail. */
		failD1?: number
		/** The first this many calls to a User object (`release` and `moveRoom`) fail. */
		failReleases?: number
		/** The first this many `Room.init` calls for the room of a rematch fail. */
		failInits?: number
		/** Every `Room.init` for the room of a rematch waits for this before it answers. */
		holdInits?: Promise<unknown>
		/** After those, this many `User.release` calls die with a defect. */
		dieReleases?: number
		duringProfileLoad?: () => Promise<unknown>
		/** The bank. 30 s by default, the old turn length, so a test that does not move times out as it always did. */
		bankSeconds?: number
		/** 0 by default, so a move leaves the mover exactly what it had. */
		incrementSeconds?: number
		afkCheckSeconds?: number
		afkAnswerSeconds?: number
		reconnectSeconds?: number
	} = {},
) => {
	const sql = memoryRoomSql()
	const sockets = fakeSockets()
	const profiles = memoryProfiles(names, {
		failFirst: options.failProfiles,
		during: options.duringProfileLoad,
	})
	const clock = testClock(1_700_000_000_000)
	const alarm = fakeAlarm()
	// The D1 of the match history, with the two players already signed up.
	const d1 = memoryDb({ failFirst: options.failD1 })
	for (const userId of [alice, budi]) {
		d1.sqlite.run("INSERT INTO users (id, display_name, created_at) VALUES (?, 'p', 0)", [userId])
	}
	const users = fakeUserNs({ failFirst: options.failReleases, dieFirst: options.dieReleases })
	const rooms = fakeRoomNs({ failFirst: options.failInits, hold: options.holdInits })
	const services = Layer.mergeAll(
		layerSql(sql.runner),
		sockets.layer,
		profiles.layer,
		alarm.layer,
		layerHistoryDb.pipe(Layer.provide(d1.layer)),
		users.layer,
		rooms.layer,
		Digest.layerWebCrypto,
	)
	const run = <A, E>(effect: Effect.Effect<A, E>) => clock.runtime.runPromise(effect)
	const runExit = <A, E>(effect: Effect.Effect<A, E>) => clock.runtime.runPromiseExit(effect)
	const build = async () => {
		const room = await run(
			RoomMethods.pipe(
				Effect.provide(
					layerRoom({
						roomId,
						bankSeconds: options.bankSeconds ?? 30,
						incrementSeconds: options.incrementSeconds ?? 0,
						afkCheckSeconds: options.afkCheckSeconds ?? 60,
						afkAnswerSeconds: options.afkAnswerSeconds ?? 15,
						reconnectSeconds: options.reconnectSeconds ?? 60,
					}).pipe(Layer.provide(services)),
				),
			),
		)
		const sendFrame = (socket: FakeSocket, frame: string | ArrayBuffer) =>
			run(room.webSocketMessage(socket, frame))
		const initWith = (s = setup, seatsOf = seats, first: Seat = "A") => room.init(s, seatsOf, first)
		const upgradeAs = (userId: UserId) =>
			room.fetch.pipe(
				Effect.provideService(
					HttpServerRequest.HttpServerRequest,
					HttpServerRequest.fromWeb(
						new Request("http://room/ws/room", { headers: { "x-user-id": userId } }),
					),
				),
			)
		return {
			init: (...args: Parameters<typeof initWith>) => run(initWith(...args)),
			initExit: (...args: Parameters<typeof initWith>) => runExit(initWith(...args)),
			/** Opens a socket for the user and returns it. */
			connect: async (userId: UserId) => {
				const before = sockets.all.length
				await run(upgradeAs(userId))
				return sockets.all[before] as FakeSocket
			},
			connectExit: (userId: UserId) => runExit(upgradeAs(userId)),
			/** The player's socket drops: it is closed, and the runtime tells the Room. */
			drop: (socket: FakeSocket, code = 1006) => {
				socket.ws.closed = { code, reason: "" }
				return run(room.webSocketClose(socket, code, "", false))
			},
			/** The Durable Object's alarm, fired by hand. */
			alarm: () => run(room.alarm()),
			/** Sends a message encoded as the client would. */
			send: (socket: FakeSocket, msg: ClientMsg) => sendFrame(socket, encodeClient(msg)),
			sendExit: (socket: FakeSocket, msg: ClientMsg) =>
				runExit(room.webSocketMessage(socket, encodeClient(msg))),
			/** Sends a frame as it is, for input the client would never send. */
			sendFrame,
		}
	}
	return { ...sql, sockets, profiles, clock, alarm, d1, users, rooms, build }
}

/**
 * `RoomNs` that records the room id and the `x-user-id` of each `fetch`, and the arguments of each `init`.
 * `fetch` answers 200. The first `failFirst` calls of either kind fail with `RpcFailed`. Every `init` waits for `hold`.
 */
export const fakeRoomNs = (options: { failFirst?: number; hold?: Promise<unknown> } = {}) => {
	let failures = options.failFirst ?? 0
	const calls: Array<{ roomId: RoomId; userId: string | undefined }> = []
	/** The headers of each forwarded request, in the order of `calls`. */
	const headers: Array<Record<string, string>> = []
	const inits: Array<{ roomId: RoomId; setup: MatchSetup; seats: Seats; firstSeat: Seat }> = []
	const down = (roomId: RoomId) =>
		failures-- > 0
			? Effect.fail(new RpcFailed({ target: roomId, message: "the Room did not answer" }))
			: undefined
	const layer = Layer.succeed(RoomNs, {
		fetch: (roomId, request) =>
			Effect.suspend(() => {
				calls.push({ roomId, userId: request.headers["x-user-id"] })
				headers.push({ ...request.headers })
				return down(roomId) ?? Effect.succeed(HttpServerResponse.text("room"))
			}),
		init: (roomId, setup, seats, firstSeat) =>
			Effect.suspend(() => {
				inits.push({ roomId, setup, seats, firstSeat })
				const { hold } = options
				const held = hold ? Effect.promise(() => hold) : Effect.void
				return held.pipe(Effect.andThen(down(roomId) ?? Effect.void))
			}),
	})
	return { calls, headers, inits, layer }
}
