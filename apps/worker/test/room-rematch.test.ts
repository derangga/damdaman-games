import { describe, expect, test } from "bun:test"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { RoomId } from "@damdaman/protocol"
import { Effect } from "effect"
import { Digest } from "effect/crypto"
import { rematchRoomId } from "../src/domain/ids.ts"
import { CLEANUP_SECONDS, REMATCH_SECONDS, RELEASE_RETRY_MS } from "../src/domain/room.ts"
import { pause } from "./queue-fakes.ts"
import { alice, budi, messages, roomHarness, roomId, seats, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"

const SECOND = 1000
const press = ClientMsg.cases["room:rematch"].make({})
const leaveMsg = ClientMsg.cases["room:leave"].make({})
const idOf = (old: RoomId) =>
	Effect.runPromise(rematchRoomId(old).pipe(Effect.provide(Digest.layerWebCrypto)))
const rematchRoom = await idOf(roomId)

const states = (socket: FakeSocket) =>
	messages(socket).filter(ServerMsg.guards["room:rematch_state"])
const moved = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["room:moved"])
const errors = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards.error)

/** Runs the call while the clock moves 100 ms at a time, because the retries of a failed call sleep on it. */
const withTime = async <A>(
	h: { clock: { advance: (ms: number) => Promise<unknown> } },
	call: Promise<A>,
) => {
	let done = false
	const ended = call.finally(() => {
		done = true
	})
	while (!done) {
		await h.clock.advance(100)
		await pause(0)
	}
	return ended
}

/** Both seats connected, then A resigns: the match ended 0 s ago, both sockets open, `firstSeat` moved first. */
const ended = async (
	options: Parameters<typeof roomHarness>[0] = {},
	firstSeat: "A" | "B" = "A",
) => {
	const h = roomHarness(options)
	const room = await h.build()
	await room.init(setup, seats, firstSeat)
	const a = await room.connect(alice)
	const b = await room.connect(budi)
	const view = messages(a).flatMap((msg) =>
		ServerMsg.guards["room:snapshot"](msg) ? [msg.view] : [],
	)[0]!
	// The seat to move resigns, so the match has a verdict and the clock has not moved.
	const mover = view.game.turn === "A" ? a : b
	await room.send(mover, ClientMsg.cases["game:resign"].make({ seq: view.seq }))
	return { h, room, a, b, endedAt: h.clock.now }
}

type World = Awaited<ReturnType<typeof ended>>

const status = (h: World["h"]) =>
	(h.sqlite.query("SELECT status FROM meta").get() as { status: string }).status
const deadlines = (h: World["h"]) =>
	(h.sqlite.query("SELECT kind FROM deadlines").all() as Array<{ kind: string }>).map((d) => d.kind)
const methods = (h: World["h"], method: string) =>
	h.users.calls.filter((call) => call.method === method)

describe("the new room's id", () => {
	test("comes from the old one: the same every time, a valid room id, and not the old one", async () => {
		expect(await idOf(roomId)).toBe(rematchRoom)
		expect(await idOf(rematchRoom)).not.toBe(rematchRoom)
		expect(rematchRoom).toMatch(/^rm_[a-z2-7]{26}$/)
		expect(rematchRoom).not.toBe(roomId)
	})
})

describe("room:rematch", () => {
	test("the first press tells both seats who is ready and when the window closes, and starts nothing", async () => {
		const { h, room, a, b, endedAt } = await ended()
		await room.send(a, press)
		for (const socket of [a, b]) {
			// The match end sent the window with nobody ready, then the press says who is.
			expect(states(socket)).toMatchObject([
				{ ready: [], deadline: endedAt + REMATCH_SECONDS * SECOND },
				{ ready: ["A"], deadline: endedAt + REMATCH_SECONDS * SECOND },
			])
		}
		expect(h.rooms.inits).toEqual([])
		expect(methods(h, "moveRoom")).toEqual([])
		expect(status(h)).toBe("ended")
	})

	test("both seats within the window: one new room with the same setup and seats and the other seat first, both users moved, both sockets told, the old room closed with no release", async () => {
		const { h, room, a, b } = await ended({}, "A")
		await room.send(a, press)
		await h.clock.advance(14 * SECOND)
		await room.send(b, press)
		expect(h.rooms.inits).toEqual([{ roomId: rematchRoom, setup, seats, firstSeat: "B" }])
		expect(h.users.calls).toEqual([
			{ method: "moveRoom", userId: alice, args: [roomId, rematchRoom] },
			{ method: "moveRoom", userId: budi, args: [roomId, rematchRoom] },
		])
		for (const socket of [a, b]) {
			expect(moved(socket)).toEqual([
				ServerMsg.cases["room:moved"].make({ newRoomId: rematchRoom }),
			])
		}
		expect(status(h)).toBe("closed")
		expect(deadlines(h)).toEqual(["cleanup"])
		expect(
			(h.sqlite.query("SELECT at FROM deadlines WHERE kind = 'cleanup'").get() as { at: number })
				.at,
		).toBe(h.clock.now + CLEANUP_SECONDS * SECOND)
		expect(methods(h, "release")).toEqual([])
	})

	test("the seat that moved second moves first in the rematch, and it swaps back the time after", async () => {
		const { room, a, b, h } = await ended({}, "B")
		await room.send(a, press)
		await room.send(b, press)
		expect(h.rooms.inits.map((init) => init.firstSeat)).toEqual(["A"])
	})

	test("the same seat pressing again changes nothing: still one ready seat, no room", async () => {
		const { h, room, a, b } = await ended()
		for (let i = 0; i < 3; i++) {
			await room.send(a, press)
		}
		expect(states(b).map((s) => s.ready)).toEqual([[], ["A"], ["A"], ["A"]])
		expect(h.rooms.inits).toEqual([])
		expect(h.users.calls).toEqual([])
		expect(status(h)).toBe("ended")
		expect(errors(a)).toEqual([])
	})

	test("a press after the move is RematchClosed to the sender, and makes no second room", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		await room.send(b, press)
		await room.send(a, press)
		expect(errors(a).map((e) => e.tag)).toEqual(["RematchClosed"])
		expect(errors(b)).toEqual([])
		expect(h.rooms.inits).toHaveLength(1)
		expect(moved(a)).toHaveLength(1)
		expect(methods(h, "moveRoom")).toHaveLength(2)
	})

	test("a press at the deadline, before the late alarm fires, is RematchClosed and marks nothing", async () => {
		const { h, room, a } = await ended()
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.send(a, press)
		expect(errors(a).map((e) => e.tag)).toEqual(["RematchClosed"])
		expect(h.sqlite.query("SELECT rematch_ready FROM state").get()).toEqual({ rematch_ready: "[]" })
		expect(h.rooms.inits).toEqual([])
	})

	test("the window passing with one seat ready closes the room, releases both, and tells both seats it is over", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		expect(status(h)).toBe("closed")
		expect(methods(h, "release").map((call) => call.userId)).toEqual([alice, budi])
		expect(h.rooms.inits).toEqual([])
		for (const socket of [a, b]) {
			expect(states(socket).at(-1)).toMatchObject({ ready: [], deadline: h.clock.now })
		}
		await room.send(b, press)
		expect(errors(b).map((e) => e.tag)).toEqual(["RematchClosed"])
		expect(h.rooms.inits).toEqual([])
	})

	test("the ready seats survive a wake from hibernation: the second press after it starts the rematch", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		const woken = await h.build()
		await woken.send(b, press)
		expect(h.rooms.inits).toHaveLength(1)
		expect(moved(a)).toHaveLength(1)
		expect(room).toBeDefined()
	})
})

describe("room:leave", () => {
	test("closes the room for both players: released, the other seat told the window is over, no room made", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		await h.clock.advance(3 * SECOND)
		await room.send(a, leaveMsg)
		expect(status(h)).toBe("closed")
		expect(methods(h, "release").map((call) => call.userId)).toEqual([alice, budi])
		expect(methods(h, "moveRoom")).toEqual([])
		expect(h.rooms.inits).toEqual([])
		expect(states(b).at(-1)).toMatchObject({ ready: [], deadline: h.clock.now })
		expect(deadlines(h)).toEqual(["cleanup"])
	})

	test("a rematch after it is RematchClosed: no second room, and nobody is left unreleased", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, leaveMsg)
		await room.send(b, press)
		await room.send(a, press)
		await room.send(a, leaveMsg)
		expect(errors(b).map((e) => e.tag)).toEqual(["RematchClosed"])
		expect(h.rooms.inits).toEqual([])
		expect(methods(h, "release")).toHaveLength(2)
		expect(methods(h, "moveRoom")).toEqual([])
		// The deadline alarm that comes after finds a closed room and does nothing.
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		expect(methods(h, "release")).toHaveLength(2)
	})

	test("a leave that races the second press: either the room closes and both are released, or the rematch is on and the leave does nothing", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		await Promise.all([room.send(b, press), room.send(a, leaveMsg)])
		const made = h.rooms.inits.length
		const released = methods(h, "release").length
		expect(made === 0 || released === 0).toBe(true)
		expect(made + released).toBeGreaterThan(0)
		expect(status(h)).toBe("closed")
	})

	test("a leave once both seats are ready does nothing: the users have moved or are moving", async () => {
		const { h, room, a, b } = await ended({ failReleases: 3 })
		await room.send(a, press)
		await withTime(h, room.send(b, press))
		// The move of the first user is stuck, so the room is still ended with both seats ready.
		expect(status(h)).toBe("ended")
		await room.send(a, leaveMsg)
		expect(status(h)).toBe("ended")
		expect(methods(h, "release")).toEqual([])
	})
})

describe("a rematch that races or fails", () => {
	test("the alarm firing while the room is being set up does not make a second room or send room:moved twice", async () => {
		let open = () => {}
		const hold = new Promise<void>((resolve) => {
			open = resolve
		})
		const { h, room, a, b } = await ended({ holdInits: hold })
		await room.send(a, press)
		await h.clock.advance((REMATCH_SECONDS - 1) * SECOND)
		const second = room.send(b, press)
		await pause(10)
		await h.clock.advance(SECOND)
		const alarm = room.alarm()
		await pause(10)
		open()
		await Promise.all([second, alarm])
		expect(new Set(h.rooms.inits.map((init) => init.roomId))).toEqual(new Set([rematchRoom]))
		expect(status(h)).toBe("closed")
		expect(moved(a)).toHaveLength(1)
		expect(moved(b)).toHaveLength(1)
		expect(methods(h, "release")).toEqual([])
		expect(deadlines(h)).toEqual(["cleanup"])
	})

	test("a new room that fails to start once is tried again, and the rematch goes on", async () => {
		const { h, room, a, b } = await ended({ failInits: 2 })
		await room.send(a, press)
		await withTime(h, room.send(b, press))
		expect(h.rooms.inits).toHaveLength(3)
		expect(moved(b)).toHaveLength(1)
		expect(status(h)).toBe("closed")
	})

	test("a new room that never starts closes the old one and releases both users, and the sockets learn the window is over", async () => {
		const { h, room, a, b } = await ended({ failInits: 3 })
		await room.send(a, press)
		await withTime(h, room.send(b, press))
		expect(status(h)).toBe("closed")
		expect(methods(h, "moveRoom")).toEqual([])
		expect(methods(h, "release").map((call) => call.userId)).toEqual([alice, budi])
		expect(moved(a)).toEqual([])
		// Both seats pressed, but the window is over: ready is empty, here and in the storage, so nothing says "starting".
		expect(states(a).at(-1)).toEqual(
			ServerMsg.cases["room:rematch_state"].make({
				seq: states(a).at(-1)!.seq,
				ready: [],
				deadline: h.clock.now,
			}),
		)
		expect(h.sqlite.query("SELECT rematch_ready FROM state").get()).toEqual({ rematch_ready: "[]" })
		const again = await room.connect(budi)
		expect(moved(again)).toEqual([])
	})

	test("a socket that opens in the old room after the move is sent room:moved again, once", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		await room.send(b, press)
		expect(moved(b)).toHaveLength(1)
		// B's socket dropped as the Room broadcast, and it comes back to the closed room.
		const again = await room.connect(budi)
		expect(messages(again).map((msg) => msg._tag)).toEqual(["room:snapshot", "room:moved"])
		expect(moved(again)).toEqual([ServerMsg.cases["room:moved"].make({ newRoomId: rematchRoom })])
		// A wake from hibernation reads the same storage.
		const woken = await h.build()
		expect(moved(await woken.connect(alice))).toHaveLength(1)
	})

	test("a room that closed by a leave or the deadline never sends room:moved to a new socket", async () => {
		const { h, room, a } = await ended()
		await room.send(a, press)
		await room.send(a, leaveMsg)
		expect(moved(await room.connect(budi))).toEqual([])
		expect(h.sqlite.query("SELECT rematch_ready FROM state").get()).toEqual({ rematch_ready: "[]" })
	})

	test("a user who cannot be moved: the room stays ended, the alarm asks again 10 s later, and room:moved waits for both", async () => {
		// The first user's three tries fail, so only the second is moved.
		const { h, room, a, b } = await ended({ failReleases: 3 })
		await room.send(a, press)
		await withTime(h, room.send(b, press))
		expect(status(h)).toBe("ended")
		expect(moved(a)).toEqual([])
		expect(methods(h, "moveRoom")).toHaveLength(4)
		const retryAt = h.clock.now + RELEASE_RETRY_MS
		expect(h.sqlite.query("SELECT at FROM deadlines WHERE kind = 'rematch'").get()).toEqual({
			at: retryAt,
		})

		// The alarm before the retry time changes nothing.
		await room.alarm()
		expect(methods(h, "moveRoom")).toHaveLength(4)

		await h.clock.advance(RELEASE_RETRY_MS)
		await room.alarm()
		expect(status(h)).toBe("closed")
		expect(new Set(h.rooms.inits.map((init) => init.roomId))).toEqual(new Set([rematchRoom]))
		expect(moved(a)).toEqual([ServerMsg.cases["room:moved"].make({ newRoomId: rematchRoom })])
		expect(moved(b)).toHaveLength(1)
		expect(methods(h, "release")).toEqual([])
		expect(deadlines(h)).toEqual(["cleanup"])
	})

	test("a socket that opens in the window is told who is ready and when it closes, and one that opens after it is not", async () => {
		const { h, room, a, endedAt } = await ended()
		await room.send(a, press)
		const again = await room.connect(budi)
		expect(messages(again).map((msg) => msg._tag)).toEqual(["room:snapshot", "room:rematch_state"])
		expect(states(again)).toMatchObject([
			{ ready: ["A"], deadline: endedAt + REMATCH_SECONDS * SECOND },
		])
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		const late = await room.connect(budi)
		expect(messages(late).map((msg) => msg._tag)).toEqual(["room:snapshot"])
	})

	test("the RoomId of the move is a real RoomId the User objects get", async () => {
		const { h, room, a, b } = await ended()
		await room.send(a, press)
		await room.send(b, press)
		const ids = h.users.calls.flatMap((call) => call.args.slice(1) as Array<RoomId>)
		expect(new Set(ids)).toEqual(new Set([rematchRoom]))
	})
})
