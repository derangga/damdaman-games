import { describe, expect, test } from "bun:test"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Effect, Layer } from "effect"
import { mmKey } from "../src/domain/matchmaker-key.ts"
import type { InternalStatus } from "../src/domain/user-status.ts"
import { MatchmakerNs } from "../src/services/matchmaker-ns.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import type { StoredValue } from "../src/services/user-storage.ts"
import { gate, pause, world } from "./queue-fakes.ts"
import { alice, budi, carol, messages, roomId } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"
import { fakeMatchmakerNs, klasik16, userHarness } from "./user-fakes.ts"

const server = ServerMsg.cases
const client = ClientMsg.cases
const join = client["queue:join"].make({ mode: 16, preset: "klasik" })
const queue = { mode: 16 as const, preset: "klasik" }

const status = (value: InternalStatus, extra: Record<string, StoredValue> = {}) =>
	["status", { status: value, ...extra }] as const

const lobbyStatus = (value: string) =>
	server["lobby:status"].make({
		status: value as "idle",
		invitesIn: [],
		inviteOut: null,
	})

/** A User object over a recording Matchmaker. `failFirst` calls to the Matchmaker fail. */
const started = async (seed: ReadonlyArray<readonly [string, StoredValue]> = [], failFirst = 0) => {
	const matchmaker = fakeMatchmakerNs({ failFirst })
	const h = userHarness({
		seed,
		profiles: { [alice]: { name: "Alice", avatarUrl: null } },
		matchmaker: matchmaker.layer,
	})
	const user = await h.build()
	return { h, matchmaker, user, socket: await user.connect() }
}

/** Runs a call that retries with `Effect.sleep`: the test clock moves in 100 ms steps until it ends. */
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

describe("queue:join", () => {
	test("idle to queued, the queue saved, the Matchmaker of that mode and preset joined, every tab told", async () => {
		const { h, matchmaker, user, socket } = await started()
		const other = await user.connect()
		await user.send(socket, join)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
		expect(matchmaker.calls).toEqual([{ method: "join", key: klasik16, userId: alice }])
		for (const tab of [socket, other]) {
			expect(messages(tab).at(-1)).toEqual(lobbyStatus("queued"))
		}
	})

	test("the key follows the mode and the preset", async () => {
		const { matchmaker, user, socket } = await started()
		await user.send(socket, client["queue:join"].make({ mode: 10, preset: "raja-terbang" }))
		expect(matchmaker.calls[0]?.key).toBe(mmKey({ mode: 10, preset: "raja-terbang" }))
	})

	test("an invited user joins the queue: only the transition, nothing else is called", async () => {
		const { h, matchmaker, user, socket } = await started([status("invited")])
		await user.send(socket, join)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
		expect(matchmaker.calls).toHaveLength(1)
	})

	test("joining twice: the second is refused with StatusConflict, and the Matchmaker hears one join", async () => {
		const { h, matchmaker, user, socket } = await started()
		await user.send(socket, join)
		await user.send(socket, join)
		expect(lastError(socket)?.tag).toBe("StatusConflict")
		expect(matchmaker.calls).toHaveLength(1)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
	})

	test("a second join that arrives while the first waits on the Matchmaker is refused", async () => {
		let release = () => {}
		const waiting = new Promise<void>((resolve) => {
			release = resolve
		})
		const calls: Array<string> = []
		const slow = Layer.succeed(MatchmakerNs, {
			join: (key) =>
				Effect.promise(() => waiting).pipe(Effect.tap(() => Effect.sync(() => calls.push(key)))),
			leave: () => Effect.void,
		})
		const h = userHarness({ matchmaker: slow })
		const user = await h.build()
		const socket = await user.connect()
		const first = user.send(socket, join)
		await pause(10)
		await user.send(socket, join)
		expect(lastError(socket)?.tag).toBe("StatusConflict")
		release()
		await first
		expect(calls).toEqual([klasik16])
	})

	for (const current of ["queued", "inviting", "accepting", "in_match"] as const) {
		test(`${current} is refused with StatusConflict, and nothing is written or called`, async () => {
			const { h, matchmaker, user, socket } = await started([status(current)])
			await user.send(socket, join)
			expect(lastError(socket)?.tag).toBe("StatusConflict")
			expect(h.kv.map.get("status")).toEqual({ status: current })
			expect(matchmaker.calls).toEqual([])
		})
	}

	test("a Matchmaker that fails twice is called a third time and the join stands", async () => {
		const { h, matchmaker, user, socket } = await started([], 2)
		await withTime(h, user.send(socket, join))
		expect(matchmaker.calls).toHaveLength(3)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
	})

	test("a Matchmaker that never answers: back to idle, every tab told, the sender gets an error", async () => {
		const { h, matchmaker, user, socket } = await started([], 3)
		const other = await user.connect()
		await withTime(h, user.send(socket, join))
		expect(matchmaker.calls).toHaveLength(3)
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
		expect(messages(socket).at(-2)).toEqual(lobbyStatus("idle"))
		expect(lastError(socket)?.tag).toBe("RpcFailed")
		expect(messages(other).at(-1)).toEqual(lobbyStatus("idle"))
	})

	test("a join whose answer was lost after the user was claimed does not reset the match", async () => {
		const holder: { user?: Awaited<ReturnType<ReturnType<typeof userHarness>["build"]>> } = {}
		const lossy = Layer.succeed(MatchmakerNs, {
			join: (key) =>
				Effect.promise(() => holder.user!.claim(roomId)).pipe(
					Effect.andThen(Effect.fail(new RpcFailed({ target: key, message: "lost" }))),
				),
			leave: () => Effect.void,
		})
		const h = userHarness({
			profiles: { [alice]: { name: "Alice", avatarUrl: null } },
			matchmaker: lossy,
		})
		holder.user = await h.build()
		const socket = await holder.user.connect()
		await withTime(h, holder.user.send(socket, join))
		expect(h.kv.map.get("status")).toMatchObject({ status: "in_match", roomId })
		expect(lastError(socket)).toBeUndefined()
	})

	test("a failed join does not reset a user who has queued elsewhere since", async () => {
		const wajib = mmKey({ mode: 16, preset: "wajib-makan" })
		const release = gate()
		const calls: Array<string> = []
		const flaky = Layer.succeed(MatchmakerNs, {
			join: (key) =>
				Effect.suspend(() => {
					calls.push(key)
					return key === klasik16
						? Effect.promise(() => release.opened).pipe(
								Effect.andThen(Effect.fail(new RpcFailed({ target: key, message: "lost" }))),
							)
						: Effect.void
				}),
			leave: () => Effect.void,
		})
		const h = userHarness({ matchmaker: flaky })
		const user = await h.build()
		const socket = await user.connect()
		const first = user.send(socket, join)
		await pause(10)
		await user.send(socket, client["queue:leave"].make({}))
		await user.send(socket, client["queue:join"].make({ mode: 16, preset: "wajib-makan" }))
		release.open()
		await withTime(h, first)
		expect(h.kv.map.get("status")).toEqual({
			status: "queued",
			queue: { mode: 16, preset: "wajib-makan" },
		})
		expect(lastError(socket)).toBeUndefined()
		expect(calls).toContain(wajib)
	})

	test("a message that decodes as queue:join with a bad preset is a bad message, not a join", async () => {
		const { matchmaker, user, socket } = await started()
		await user.sendFrame(socket, JSON.stringify({ ...join, preset: "nope" }))
		expect(lastError(socket)?.tag).toBe("ParseError")
		expect(matchmaker.calls).toEqual([])
	})
})

describe("queue:leave", () => {
	test("queued to idle, the Matchmaker told, every tab told", async () => {
		const { h, matchmaker, user, socket } = await started()
		const other = await user.connect()
		await user.send(socket, join)
		await user.send(socket, client["queue:leave"].make({}))
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
		expect(matchmaker.calls.map((c) => c.method)).toEqual(["join", "leave"])
		expect(matchmaker.calls[1]).toEqual({ method: "leave", key: klasik16, userId: alice })
		for (const tab of [socket, other]) {
			expect(messages(tab).at(-1)).toEqual(lobbyStatus("idle"))
		}
	})

	for (const current of ["idle", "invited", "in_match"] as const) {
		test(`${current} is refused with StatusConflict`, async () => {
			const { h, matchmaker, user, socket } = await started([status(current)])
			await user.send(socket, client["queue:leave"].make({}))
			expect(lastError(socket)?.tag).toBe("StatusConflict")
			expect(h.kv.map.get("status")).toEqual({ status: current })
			expect(matchmaker.calls).toEqual([])
		})
	}

	test("a queued user with no saved queue goes idle without a call", async () => {
		const { h, matchmaker, user, socket } = await started([status("queued")])
		await user.send(socket, client["queue:leave"].make({}))
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
		expect(matchmaker.calls).toEqual([])
	})

	test("a Matchmaker that does not answer is logged, and the user is idle all the same", async () => {
		const { h, matchmaker, user, socket } = await started([status("queued", { queue })], 3)
		await withTime(h, user.send(socket, client["queue:leave"].make({})))
		expect(matchmaker.calls).toHaveLength(3)
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
		expect(messages(socket).at(-1)).toEqual(lobbyStatus("idle"))
	})
})

const lastError = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards.error).at(-1)

const dina = `us_${"d".repeat(26)}` as UserId

const joined = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["match:found"])

describe("two players in the queue", () => {
	test("who queue the same preset get match:found with the same room, and each other as the opponent", async () => {
		const w = world()
		await w.matchmaker(klasik16)
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		await a.user.send(a.socket, join)
		expect(joined(a.socket)).toEqual([])
		await b.user.send(b.socket, join)
		const [foundA] = joined(a.socket)
		const [foundB] = joined(b.socket)
		expect(joined(a.socket)).toHaveLength(1)
		expect(joined(b.socket)).toHaveLength(1)
		expect(foundA?.roomId).toBe(foundB?.roomId)
		expect(foundA?.opponent).toMatchObject({ userId: budi, name: "Budi" })
		expect(foundB?.opponent).toMatchObject({ userId: alice, name: "Alice" })
		expect(w.rooms.inits).toHaveLength(1)
		expect(w.rooms.inits[0]).toMatchObject({
			roomId: foundA?.roomId,
			seats: { A: alice, B: budi },
		})
		for (const p of [a, b]) {
			expect(p.h.kv.map.get("status")).toMatchObject({ status: "in_match", roomId: foundA?.roomId })
		}
		expect(w.harness(klasik16).waiting()).toEqual([])
	})

	test("a tab that opens after the match still learns the room", async () => {
		const w = await (async () => {
			const world_ = world()
			await world_.matchmaker(klasik16)
			return world_
		})()
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		await a.user.send(a.socket, join)
		await b.user.send(b.socket, join)
		const late = await a.user.connect()
		expect(messages(late).map((m) => m._tag)).toEqual(["lobby:status", "match:found"])
		expect(messages(late)[1]).toEqual(joined(a.socket)[0])
	})

	test("who queue different presets are not paired", async () => {
		const w = world()
		await w.matchmaker(klasik16)
		await w.matchmaker(mmKey({ mode: 16, preset: "wajib-makan" }))
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		await a.user.send(a.socket, join)
		await b.user.send(b.socket, client["queue:join"].make({ mode: 16, preset: "wajib-makan" }))
		expect(w.rooms.inits).toEqual([])
		expect(w.harness(klasik16).waiting()).toEqual([alice])
		expect(w.harness(mmKey({ mode: 16, preset: "wajib-makan" })).waiting()).toEqual([budi])
	})

	test("a player who leaves during the pairing is dropped, and the other stays at the front", async () => {
		const w = world()
		await w.matchmaker(klasik16)
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		const c = await w.start(carol, "Carol")
		await a.user.send(a.socket, join)
		const open = w.holdClaim(budi)
		const pairing = b.user.send(b.socket, join)
		await pause(20)
		// The Matchmaker holds budi's claim, with alice already claimed. Budi leaves now.
		await b.user.send(b.socket, client["queue:leave"].make({}))
		expect(b.h.kv.map.get("status")).toEqual({ status: "idle" })
		open()
		await pairing
		expect(w.rooms.inits).toEqual([])
		expect(w.harness(klasik16).waiting()).toEqual([alice])
		expect(a.h.kv.map.get("status")).toEqual({ status: "queued", queue })
		expect(messages(a.socket).at(-1)).toEqual(lobbyStatus("queued"))
		expect(joined(a.socket)).toEqual([])
		// The next player pairs with alice, who is still first.
		await c.user.send(c.socket, join)
		expect(w.rooms.inits.map((i) => i.seats)).toEqual([{ A: alice, B: carol }])
		expect(joined(a.socket)).toHaveLength(1)
		expect(joined(c.socket)).toHaveLength(1)
		expect(joined(b.socket)).toEqual([])
	})

	test("a stale entry in one Matchmaker cannot claim a user who queued on another", async () => {
		const wajib = mmKey({ mode: 16, preset: "wajib-makan" })
		const w = world()
		await w.matchmaker(klasik16)
		await w.matchmaker(wajib)
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		// A `leave` that never got through left alice in the klasik list.
		w.harness(klasik16).kv.map.set("waiting", [{ userId: alice, joinedAt: 1 }])
		await a.user.send(a.socket, client["queue:join"].make({ mode: 16, preset: "wajib-makan" }))
		await b.user.send(b.socket, join)
		expect(w.rooms.inits).toEqual([])
		expect(w.harness(klasik16).waiting()).toEqual([budi])
		expect(w.harness(wajib).waiting()).toEqual([alice])
		expect(a.h.kv.map.get("status")).toEqual({
			status: "queued",
			queue: { mode: 16, preset: "wajib-makan" },
		})
		expect(joined(a.socket)).toEqual([])
	})

	test("a player who left before the claim is dropped, and the other stays first", async () => {
		const w = world()
		await w.matchmaker(klasik16)
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		const hold = w.holdClaim(alice)
		const first = a.user.send(a.socket, join)
		await first
		const pairing = b.user.send(b.socket, join)
		await pause(20)
		await a.user.send(a.socket, client["queue:leave"].make({}))
		hold()
		await pairing
		expect(w.rooms.inits).toEqual([])
		expect(w.harness(klasik16).waiting()).toEqual([budi])
		expect(b.h.kv.map.get("status")).toEqual({ status: "queued", queue })
	})

	test("Room.init that fails for good releases both players to idle", async () => {
		const w = world({ roomFailures: 3 })
		await w.matchmaker(klasik16)
		const a = await w.start(alice, "Alice")
		const b = await w.start(budi, "Budi")
		await a.user.send(a.socket, join)
		// The Matchmaker dies in budi's `join`, so budi's User object retries it. The retry finds no pair, and succeeds.
		await withTime(b.h, b.user.send(b.socket, join))
		expect(w.rooms.inits).toHaveLength(3)
		for (const p of [a, b]) {
			expect(p.h.kv.map.get("status")).toEqual({ status: "idle" })
			expect(joined(p.socket)).toEqual([])
			expect(messages(p.socket).filter(ServerMsg.guards["lobby:status"]).at(-1)).toEqual(
				lobbyStatus("idle"),
			)
		}
	})

	test("four players make two matches, and no player is in two", async () => {
		const w = world()
		await w.matchmaker(klasik16)
		const players = await Promise.all(
			[alice, budi, carol, dina].map((id, i) => w.start(id, `P${i}`)),
		)
		await Promise.all(players.map((p) => p.user.send(p.socket, join)))
		expect(w.rooms.inits).toHaveLength(2)
		const seated = w.rooms.inits.flatMap((i) => [i.seats.A, i.seats.B])
		expect([...seated].sort()).toEqual([alice, budi, carol, dina])
		const rooms = players.map((p) => joined(p.socket).map((m) => m.roomId))
		expect(rooms.every((r) => r.length === 1)).toBe(true)
		expect(new Set(rooms.flat()).size).toBe(2)
	})
})
