import { describe, expect, test } from "bun:test"
import { initialState, legalTurns, presetRules } from "@damdaman/engine"
import { Cause, Exit, Option, Schema } from "effect"
import { ClientMsg, GameState, ServerMsg, OPENING_MS } from "@damdaman/protocol"
import { BAD_MESSAGE_WINDOW_MS, CLOSE, InitConflict, MAX_BAD_MESSAGES } from "../src/domain/room.ts"
import { alice, budi, carol, messages, roomHarness, roomId, seats, setup } from "./room-fakes.ts"

const client = ClientMsg.cases
const server = ServerMsg.cases
import type { FakeSocket } from "./room-fakes.ts"

const snapshots = (socket: FakeSocket) =>
	messages(socket).flatMap((msg) => (ServerMsg.guards["room:snapshot"](msg) ? [msg.view] : []))

const errors = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards.error)

/** The snapshot a socket got last, without `serverNow`, which differs by the clock. */
const lastView = (socket: FakeSocket) => {
	const { serverNow: _, ...view } = snapshots(socket).at(-1)!
	return view
}

const started = async () => {
	const h = roomHarness()
	const room = await h.build()
	await room.init()
	return { h, room }
}

describe("a player connects", () => {
	test("gets a room:snapshot with `you` set to their seat", async () => {
		const { h, room } = await started()
		const a = await room.connect(alice)
		const b = await room.connect(budi)

		expect(a.ws.closed).toBeNull()
		const [viewA] = snapshots(a)
		// The second seat's connect starts the match, so the first seat gets a `playing` snapshot too.
		expect(snapshots(a)).toHaveLength(2)
		expect(snapshots(a)[1]).toMatchObject({ you: "A", status: "playing" })
		expect(viewA).toMatchObject({
			you: "A",
			roomId,
			seq: 0,
			status: "waiting",
			drawOffer: null,
			serverNow: h.clock.now,
			turnDeadline: 0,
			banks: { A: 30_000, B: 30_000 },
			afkDeadline: null,
			setup,
			seats: {
				A: { userId: alice, name: "Alice", avatarUrl: null, connected: true },
				B: { userId: budi, name: "Budi", connected: false },
			},
		})
		expect(snapshots(b)[0]).toMatchObject({ you: "B" })
		// The board crosses the socket as entries and decodes back to the engine's state.
		expect(viewA!.game).toEqual(initialState(presetRules("klasik", 16), "A"))
	})

	test("the snapshot says who has a socket open", async () => {
		const { room } = await started()
		await room.connect(alice)
		const b = await room.connect(budi)
		expect(snapshots(b)[0]!.seats).toMatchObject({ A: { connected: true }, B: { connected: true } })
	})

	test("the first seat is the one init was given", async () => {
		const h = roomHarness()
		const room = await h.build()
		await room.init(setup, seats, "B")
		expect(snapshots(await room.connect(alice))[0]!.game.turn).toBe("B")
	})
})

describe("the match starts", () => {
	test("when both seats have connected: playing, with the turn clock saved", async () => {
		const { h, room } = await started()
		const a = await room.connect(alice)
		expect(snapshots(a)[0]!.status).toBe("waiting")
		expect(h.sqlite.query("SELECT status FROM meta").get()).toEqual({ status: "waiting" })

		await h.clock.advance(5000)
		const b = await room.connect(budi)
		expect(snapshots(b)[0]).toMatchObject({
			status: "playing",
			banks: { A: 30_000, B: 30_000 },
			turnDeadline: h.clock.now + 30_000 + OPENING_MS,
		})
		expect(h.sqlite.query("SELECT status FROM meta").get()).toEqual({ status: "playing" })
		expect(h.sqlite.query("SELECT turn_deadline FROM state").get()).toEqual({
			turn_deadline: h.clock.now + 30_000 + OPENING_MS,
		})
	})

	test("both seats count even when the first player left before the second came", async () => {
		const { room } = await started()
		const a = await room.connect(alice)
		a.ws.closed = { code: 1001, reason: "gone" }
		const b = await room.connect(budi)
		expect(snapshots(b)[0]!.status).toBe("playing")
	})

	test("a reconnect does not move the turn clock", async () => {
		const { h, room } = await started()
		await room.connect(alice)
		await room.connect(budi)
		const deadline = h.sqlite.query("SELECT turn_deadline FROM state").get()
		await h.clock.advance(10_000)
		await room.connect(alice)
		expect(h.sqlite.query("SELECT turn_deadline FROM state").get()).toEqual(deadline)
	})
})

describe("close codes", () => {
	test("4001: a second socket for a seat replaces the first", async () => {
		const { room } = await started()
		const first = await room.connect(alice)
		const second = await room.connect(alice)
		expect(first.ws.closed).toEqual({ code: CLOSE.replaced, reason: "opened in another tab" })
		expect(second.ws.closed).toBeNull()
		expect(snapshots(second)).toHaveLength(1)
		// The other seat is not touched.
		const b = await room.connect(budi)
		expect(second.ws.closed).toBeNull()
		expect(b.ws.closed).toBeNull()
	})

	test("4003: a user with no seat", async () => {
		const { room } = await started()
		const a = await room.connect(alice)
		const stranger = await room.connect(carol)
		expect(stranger.ws.closed?.code).toBe(4003)
		expect(stranger.ws.sent).toEqual([])
		expect(a.ws.closed).toBeNull()
		// A stranger does not count as a seat, and does not start the match.
		expect(snapshots(await room.connect(alice))[0]!.status).toBe("waiting")
	})

	test("4003: a Room that was never set up has no seats", async () => {
		const room = await roomHarness().build()
		expect((await room.connect(alice)).ws.closed?.code).toBe(4003)
	})

	test("1008: the 10th bad message in one minute", async () => {
		const { h, room } = await started()
		const a = await room.connect(alice)
		for (let i = 1; i < MAX_BAD_MESSAGES; i++) {
			await room.sendFrame(a, i % 2 ? "not json" : '{"_tag":"nope"}')
			await h.clock.advance(1000)
		}
		expect(a.ws.closed).toBeNull()
		// Each of the 9 got the `error` reply, after the one snapshot.
		expect(errors(a)).toHaveLength(MAX_BAD_MESSAGES - 1)
		await room.sendFrame(a, "{")
		expect(a.ws.closed).toEqual({ code: 1008, reason: "too many bad messages" })
		expect(CLOSE.badMessages).toBe(1008)
		// The 10th is answered too, and then the socket closes.
		expect(errors(a)).toHaveLength(MAX_BAD_MESSAGES)
	})

	test("a bad message is answered with an error message to the sender only", async () => {
		const { room } = await started()
		const a = await room.connect(alice)
		const b = await room.connect(budi)
		await room.sendFrame(a, "not json")
		await room.sendFrame(a, '{"_tag":"nope"}')
		await room.sendFrame(a, '{"_tag":"game:turn","seq":-1,"path":[]}')
		expect(errors(a)).toEqual(
			Array.from({ length: 3 }, () =>
				server.error.make({ tag: "ParseError", message: "Not a valid room message" }),
			),
		)
		expect(snapshots(a)).toHaveLength(2)
		expect(messages(b).map((m) => m._tag)).toEqual(["room:snapshot"])
		expect(a.ws.closed).toBeNull()
	})

	test("1008 counts a rolling minute: slow bad messages never add up", async () => {
		const { h, room } = await started()
		const a = await room.connect(alice)
		for (let i = 0; i < MAX_BAD_MESSAGES * 3; i++) {
			await room.sendFrame(a, "nope")
			await h.clock.advance(BAD_MESSAGE_WINDOW_MS / 5)
		}
		expect(a.ws.closed).toBeNull()
	})

	test("1008: the count is for each socket", async () => {
		const { room } = await started()
		const a = await room.connect(alice)
		const b = await room.connect(budi)
		for (let i = 0; i < MAX_BAD_MESSAGES; i++) {
			await room.sendFrame(a, "nope")
		}
		expect(a.ws.closed?.code).toBe(1008)
		expect(b.ws.closed).toBeNull()
	})

	test("1011: a profile that fails twice closes the socket and sends nothing", async () => {
		const h = roomHarness({ failProfiles: 2 })
		const room = await h.build()
		await room.init()
		const a = await room.connect(alice)
		expect(a.ws.closed?.code).toBe(1011)
		expect(a.ws.sent).toEqual([])
		expect(h.profiles.loads).toHaveLength(2)
	})

	test("a profile that fails once is retried", async () => {
		const h = roomHarness({ failProfiles: 1 })
		const room = await h.build()
		await room.init()
		const a = await room.connect(alice)
		expect(a.ws.closed).toBeNull()
		expect(snapshots(a)).toHaveLength(1)
	})
})

describe("messages", () => {
	test("room:sync sends a fresh snapshot to that socket only", async () => {
		const { h, room } = await started()
		const a = await room.connect(alice)
		const b = await room.connect(budi)
		await h.clock.advance(2000)
		await room.send(a, client["room:sync"].make({}))
		expect(snapshots(a)).toHaveLength(3)
		expect(snapshots(b)).toHaveLength(1)
		expect(snapshots(a)[2]).toMatchObject({ you: "A", status: "playing", serverNow: h.clock.now })
		expect(a.ws.closed).toBeNull()
	})

	test("a binary frame decodes like a text one", async () => {
		const { room } = await started()
		const a = await room.connect(alice)
		await room.sendFrame(a, new TextEncoder().encode('{"_tag":"room:sync"}').buffer)
		expect(snapshots(a)).toHaveLength(2)
	})

	test("room:rematch while the match is on is RematchClosed to the sender, and room:leave does nothing", async () => {
		const { room } = await started()
		const a = await room.connect(alice)
		const b = await room.connect(budi)
		for (let i = 0; i < 3; i++) {
			await room.send(a, client["room:rematch"].make({}))
			await room.send(a, client["room:leave"].make({}))
		}
		expect(errors(a).map((e) => e.tag)).toEqual(Array(3).fill("RematchClosed"))
		expect(errors(b)).toEqual([])
		expect(a.ws.closed).toBeNull()
	})
})

describe("hibernation", () => {
	test("a Room built again over the same storage serves the same snapshot", async () => {
		const { h, room } = await started()
		await room.connect(alice)
		const b = await room.connect(budi)
		const before = lastView(b)

		await h.clock.advance(OPENING_MS + 7000)
		const woken = await h.build()
		const again = await woken.connect(budi)

		expect(again).not.toBe(b)
		// Only the clock of A, who is to move, has run.
		expect(lastView(again)).toEqual({ ...before, banks: { A: 23_000, B: 30_000 } })
		expect(snapshots(again)[0]!.serverNow).toBe(h.clock.now)
	})

	test("a Room that woke before the second player came still starts the match", async () => {
		const { h, room } = await started()
		await room.connect(alice)
		const woken = await h.build()
		const b = await woken.connect(budi)
		expect(snapshots(b)[0]!.status).toBe("playing")
	})

	test("the new Room serves sync, and its profiles are read again", async () => {
		const { h, room } = await started()
		await room.connect(alice)
		const loads = h.profiles.loads.length
		await room.send(await room.connect(alice), client["room:sync"].make({}))
		// Cached while the object stays awake.
		expect(h.profiles.loads).toHaveLength(loads)
		const woken = await h.build()
		await woken.connect(alice)
		expect(h.profiles.loads.length).toBeGreaterThan(loads)
	})

	test("building the Room again does not touch what init saved", async () => {
		const { h } = await started()
		const rows = () => h.sqlite.query("SELECT * FROM meta, state").all()
		const before = rows()
		await h.build()
		await h.build()
		expect(rows()).toEqual(before)
	})

	test("storage that fails to decode dies", async () => {
		const { h, room } = await started()
		h.sqlite.run("UPDATE state SET game = 'oops'")
		expect(Exit.hasDies(await room.connectExit(alice))).toBe(true)
	})

	test("a message that dies closes the sender's socket with 1011", async () => {
		const { h, room } = await started()
		const a = await room.connect(alice)
		const b = await room.connect(budi)
		h.sqlite.run("UPDATE state SET game = 'oops'")
		expect(Exit.hasDies(await room.sendExit(a, client["room:sync"].make({})))).toBe(true)
		expect(a.ws.closed).toEqual({ code: CLOSE.serverError, reason: "server error" })
		expect(b.ws.closed).toBeNull()
	})
})

describe("storage tables", () => {
	test("the constructor creates all seven tables, and schema_version is 1", async () => {
		const { h } = await started()
		const tables = h.sqlite
			.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
			.all()
		expect(tables).toEqual([
			{ name: "clock" },
			{ name: "deadlines" },
			{ name: "meta" },
			{ name: "moves" },
			{ name: "outbox" },
			{ name: "state" },
			{ name: "tallies" },
		])
		expect(h.sqlite.query("SELECT schema_version FROM meta").get()).toEqual({ schema_version: 1 })
	})

	test("init saves the start position as the protocol's JSON", async () => {
		const { h } = await started()
		const row = h.sqlite.query("SELECT seq, game, rematch_ready FROM state").get() as {
			seq: number
			game: string
			rematch_ready: string
		}
		expect(row.seq).toBe(0)
		expect(row.rematch_ready).toBe("[]")
		expect(Array.isArray(JSON.parse(row.game).board)).toBe(true)
		expect(Schema.decodeUnknownSync(Schema.fromJsonString(GameState))(row.game)).toEqual(
			initialState(setup.rules, "A"),
		)
	})

	test("a Room with an older schema_version ends its match as aborted", async () => {
		const { h, room } = await started()
		await room.connect(alice)
		h.sqlite.run("UPDATE meta SET schema_version = 0")
		const woken = await h.build()
		const a = await woken.connect(alice)
		expect(snapshots(a)[0]!.status).toBe("ended")
		// Both seats connecting does not bring it back.
		expect(snapshots(await woken.connect(budi))[0]!.status).toBe("ended")
	})
})

describe("init", () => {
	test("twice with the same match is a no-op", async () => {
		const { h, room } = await started()
		await room.connect(alice)
		await room.connect(budi)
		const rows = () => h.sqlite.query("SELECT * FROM meta, state").all()
		const before = rows()
		await h.clock.advance(60_000)
		await room.init()
		await room.init(structuredClone(setup), { ...seats })
		expect(rows()).toEqual(before)
	})

	test("another setup, seats or first seat fails with InitConflict and changes nothing", async () => {
		const { h, room } = await started()
		const rows = () => h.sqlite.query("SELECT * FROM meta, state").all()
		const before = rows()
		const other = { rules: presetRules("wajib-makan", 16), preset: "wajib-makan" as const }
		for (const attempt of [
			() => room.initExit(other),
			() => room.initExit(setup, { A: budi, B: alice }),
			() => room.initExit(setup, { A: alice, B: carol }),
			() => room.initExit(setup, seats, "B"),
		]) {
			const exit = await attempt()
			expect(Exit.isFailure(exit)).toBe(true)
			const error = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none()
			expect(Option.getOrNull(error)).toBeInstanceOf(InitConflict)
		}
		expect(rows()).toEqual(before)
	})
})

describe("a snapshot never goes out older than a broadcast", () => {
	test("a turn that commits while the profiles load is in the snapshot", async () => {
		let during: () => Promise<unknown> = async () => {}
		const h = roomHarness({ duringProfileLoad: () => during() })
		const first = await h.build()
		await first.init()
		const a = await first.connect(alice)
		await first.connect(budi)
		// A woken Room has an empty profile cache, so the next snapshot waits on "D1".
		const room = await h.build()
		const turn = legalTurns(initialState(setup.rules, "A"))[0]!
		let played = false
		during = async () => {
			if (played) {
				return
			}
			played = true
			await room.send(a, client["game:turn"].make({ seq: 0, path: turn.path }))
		}
		await room.send(a, client["room:sync"].make({}))

		const got = messages(a)
		expect(got.map((msg) => msg._tag).slice(-2)).toEqual(["game:turn_played", "room:snapshot"])
		const broadcast = got.at(-2)
		const snapshot = got.at(-1)
		expect(broadcast).toMatchObject({ seq: 1 })
		expect(snapshot).toMatchObject({ view: { seq: 1 } })
	})
})
