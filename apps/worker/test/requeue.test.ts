import { describe, expect, test } from "bun:test"
import { initialState, legalTurns } from "@damdaman/engine"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { RoomId, UserId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { Digest } from "effect/crypto"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import { layerRoom, REMATCH_SECONDS, RoomMethods } from "../src/domain/room.ts"
import { layerHistoryDb } from "../src/services/history.ts"
import { MatchmakerNs } from "../src/services/matchmaker-ns.ts"
import { RoomNs, RpcFailed } from "../src/services/room-ns.ts"
import { layerSql } from "../src/services/room-storage.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { memoryDb } from "./db-sqlite.ts"
import { matchmakerHarness } from "./queue-fakes.ts"
import {
	alice,
	budi,
	fakeSockets,
	memoryProfiles,
	memoryRoomSql,
	messages,
	setup,
	testClock,
} from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"
import { fakeAlarm, klasik16, userHarness } from "./user-fakes.ts"

const client = ClientMsg.cases
const encodeClient = Schema.encodeSync(Schema.fromJsonString(ClientMsg))
const SECOND = 1000
const queue = client["queue:join"].make({ mode: 16, preset: "klasik" })

/** Real User, Matchmaker and Room objects in one process, calling each other through their real methods. */
const world = async () => {
	const clock = testClock(1_700_000_000_000)
	await clock.advance(0)
	const run = <A, E>(effect: Effect.Effect<A, E>) => clock.runtime.runPromise(effect)
	const users = new Map<UserId, Awaited<ReturnType<ReturnType<typeof userHarness>["build"]>>>()
	const rooms = new Map<RoomId, Awaited<ReturnType<typeof makeRoom>>>()
	const rpc = <A>(target: UserId | RoomId, call: () => Promise<A>) =>
		Effect.tryPromise({
			try: call,
			catch: (error) => new RpcFailed({ target, message: String(error) }),
		})
	const user = (userId: UserId) => users.get(userId)!
	const usersNs = Layer.succeed(UserNs, {
		fetch: () => Effect.die("unused"),
		claim: (userId, roomId, key) =>
			Effect.promise(() => user(userId).claimExit(roomId, key)).pipe(Effect.flatten),
		unclaim: (userId, roomId) => rpc(userId, () => user(userId).unclaim(roomId)),
		notifyMatch: (userId, roomId, opponent) =>
			rpc(userId, () => user(userId).notifyMatch(roomId, opponent)),
		moveRoom: (userId, oldId, newId) => rpc(userId, () => user(userId).moveRoom(oldId, newId)),
		release: (userId, roomId) => rpc(userId, () => user(userId).release(roomId)),
		setProfile: () => Effect.die("unused"),
		openInvite: () => Effect.die("unused"),
		deliverInvite: () => Effect.die("unused"),
		acceptInvite: () => Effect.die("unused"),
		declineInvite: () => Effect.die("unused"),
		closeInvite: () => Effect.die("unused"),
		checkClosable: () => Effect.die("unused"),
		friendsChanged: () => Effect.die("unused"),
		presence: () => Effect.die("unused"),
		closeAccount: () => Effect.die("unused"),
	})
	const roomsNs = Layer.succeed(RoomNs, {
		fetch: () => Effect.die("unused"),
		init: (roomId, roomSetup, seats, firstSeat) =>
			rpc(roomId, async () => {
				const room = rooms.get(roomId) ?? (await makeRoom(roomId))
				rooms.set(roomId, room)
				await run(room.methods.init(roomSetup, seats, firstSeat))
			}),
	})
	const makeRoom = async (roomId: RoomId) => {
		const sql = memoryRoomSql()
		const sockets = fakeSockets()
		const d1 = memoryDb()
		for (const userId of [alice, budi]) {
			d1.sqlite.run("INSERT INTO users (id, display_name, created_at) VALUES (?, 'p', 0)", [userId])
		}
		const services = Layer.mergeAll(
			layerSql(sql.runner),
			sockets.layer,
			memoryProfiles({
				[alice]: { name: "Alice", avatarUrl: null },
				[budi]: { name: "Budi", avatarUrl: null },
			}).layer,
			fakeAlarm().layer,
			layerHistoryDb.pipe(Layer.provide(d1.layer)),
			usersNs,
			roomsNs,
			Digest.layerWebCrypto,
		)
		const methods = await run(
			RoomMethods.pipe(
				Effect.provide(
					layerRoom({
						roomId,
						bankSeconds: 30,
						incrementSeconds: 0,
						afkCheckSeconds: 60,
						afkAnswerSeconds: 15,
						reconnectSeconds: 60,
					}).pipe(Layer.provide(services)),
				),
			),
		)
		return { methods, sockets }
	}
	const matchmaker = await matchmakerHarness({
		users: usersNs,
		rooms: roomsNs,
		key: klasik16,
	}).build()
	const matchmakerNs = Layer.succeed(MatchmakerNs, {
		join: (_key, userId) => rpc(userId, () => matchmaker.join(userId)),
		leave: (_key, userId) => rpc(userId, () => matchmaker.leave(userId)),
	})
	const player = async (userId: UserId, name: string) => {
		const h = userHarness({
			userId,
			clock,
			profiles: { [userId]: { name, avatarUrl: null } },
			matchmaker: matchmakerNs,
		})
		const object = await h.build()
		users.set(userId, object)
		const lobby = await object.connect()
		return {
			/** The room of the last `match:found` this player was sent. */
			matched: () =>
				messages(lobby)
					.filter(ServerMsg.guards["match:found"])
					.map((found) => found.roomId),
			status: () => messages(lobby).filter(ServerMsg.guards["lobby:status"]).at(-1)?.status,
			queue: () => object.send(lobby, queue),
			/** Opens the player's room socket, as the client does when the lobby finds a match. */
			open: async (roomId: RoomId) => {
				const room = rooms.get(roomId)!
				const before = room.sockets.all.length
				await run(
					room.methods.fetch.pipe(
						Effect.provideService(
							HttpServerRequest.HttpServerRequest,
							HttpServerRequest.fromWeb(
								new Request("http://room/ws/room", { headers: { "x-user-id": userId } }),
							),
						),
					),
				)
				return room.sockets.all[before] as FakeSocket
			},
		}
	}
	return {
		clock,
		player,
		/** Sends a message on a room socket. */
		send: (roomId: RoomId, socket: FakeSocket, msg: ClientMsg) =>
			run(rooms.get(roomId)!.methods.webSocketMessage(socket, encodeClient(msg))),
		alarm: (roomId: RoomId) => run(rooms.get(roomId)!.methods.alarm()),
	}
}

/** The view a client holds: the last `room:snapshot` of its socket. */
const view = (socket: FakeSocket) =>
	messages(socket).filter(ServerMsg.guards["room:snapshot"]).at(-1)!.view
const played = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["game:turn_played"])

describe("two players meet again after a timeout win", () => {
	for (const [how, end] of [
		["Back to lobby", "leave"],
		["the rematch window running out", "window"],
	] as const) {
		test(`after ${how}, the second room starts for both seats and accepts a turn`, async () => {
			const w = await world()
			const a = await w.player(alice, "Alice")
			const b = await w.player(budi, "Budi")
			await a.queue()
			await b.queue()
			const [first] = a.matched()
			expect(first).toBeDefined()
			const sa = await a.open(first!)
			await b.open(first!)

			// Nobody moves, and the clock runs out for the seat to move.
			await w.clock.advance(30 * SECOND)
			await w.alarm(first!)
			if (end === "leave") {
				await w.send(first!, sa, client["room:leave"].make({}))
			} else {
				await w.clock.advance(REMATCH_SECONDS * SECOND)
				await w.alarm(first!)
			}
			expect([a.status(), b.status()]).toEqual(["idle", "idle"])

			await a.queue()
			await b.queue()
			const second = a.matched().at(-1)!
			expect(second).not.toBe(first)
			expect(b.matched().at(-1)).toBe(second)
			const sockets = [await a.open(second), await b.open(second)]

			// The seat that connected first was sent its snapshot before the match began, so the Room must send another.
			for (const socket of sockets) {
				expect(view(socket).status).toBe("playing")
			}
			const mover = sockets.find((socket) => view(socket).you === view(socket).game.turn)!
			const turn = legalTurns(initialState(setup.rules, view(mover).you))[0]!
			await w.send(
				second,
				mover,
				client["game:turn"].make({ seq: view(mover).seq, path: turn.path }),
			)
			for (const socket of sockets) {
				expect(played(socket)).toHaveLength(1)
			}
		})
	}
})
