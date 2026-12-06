import { describe, expect, test } from "bun:test"
import { presetRules } from "@damdaman/engine"
import type { UserId } from "@damdaman/protocol"
import { Effect, Exit } from "effect"
import { StatusConflict } from "../src/domain/user-status.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import { matchmakerHarness, pause, scriptedUserNs } from "./queue-fakes.ts"
import { alice, budi, carol, fakeRoomNs } from "./room-fakes.ts"
import { cardOf, klasik16 } from "./user-fakes.ts"

const dina = `us_${"d".repeat(26)}` as UserId

const started = async (
	options: {
		claim?: NonNullable<Parameters<typeof scriptedUserNs>[0]>["claim"]
		roomFailures?: number
	} = {},
) => {
	const users = scriptedUserNs({ claim: options.claim })
	const rooms = fakeRoomNs({ failFirst: options.roomFailures })
	const h = matchmakerHarness({ users: users.layer, rooms: rooms.layer })
	return { h, users, rooms, mm: await h.build() }
}

describe("join and leave", () => {
	test("join adds a user once, and a repeat changes nothing", async () => {
		const { h, mm } = await started()
		await mm.join(alice)
		await mm.join(alice)
		expect(h.waiting()).toEqual([alice])
	})

	test("leave removes the user, and leave of an absent user does nothing", async () => {
		const { h, mm } = await started()
		await mm.join(alice)
		await mm.leave(budi)
		expect(h.waiting()).toEqual([alice])
		await mm.leave(alice)
		await mm.leave(alice)
		expect(h.waiting()).toEqual([])
	})

	test("one user alone is not paired, and nobody is called", async () => {
		const { users, rooms, mm } = await started()
		await mm.join(alice)
		expect(users.calls).toEqual([])
		expect(rooms.inits).toEqual([])
	})

	test("the list survives a wake from eviction", async () => {
		const { h, mm } = await started()
		await mm.join(alice)
		const woken = await h.build()
		await woken.join(budi)
		expect(h.waiting()).toEqual([])
	})
})

describe("pairing", () => {
	test("two waiting users: both claimed with one room, Room.init, then both told of the other", async () => {
		const { h, users, rooms, mm } = await started()
		await mm.join(alice)
		await mm.join(budi)
		const claims = users.called("claim")
		expect(claims.map((c) => c.userId)).toEqual([alice, budi])
		const roomId = users.firstRoom()
		expect(claims.every((c) => c.roomId === roomId)).toBe(true)
		expect(rooms.inits).toHaveLength(1)
		expect(rooms.inits[0]).toMatchObject({
			roomId,
			setup: { rules: presetRules("klasik", 16), preset: "klasik" },
			seats: { A: alice, B: budi },
		})
		expect(["A", "B"]).toContain(rooms.inits[0]?.firstSeat ?? "")
		expect(users.called("notifyMatch")).toEqual([
			{ method: "notifyMatch", userId: alice, roomId, card: cardOf(budi) },
			{ method: "notifyMatch", userId: budi, roomId, card: cardOf(alice) },
		])
		expect(h.waiting()).toEqual([])
	})

	test("every claim names the Matchmaker's key", async () => {
		const { users, mm } = await started()
		await mm.join(alice)
		await mm.join(budi)
		expect(users.claimKeys).toEqual([klasik16, klasik16])
	})

	test("claims come before the Room, and the Room before the notices", async () => {
		const { users, rooms, mm } = await started()
		await mm.join(alice)
		await mm.join(budi)
		expect(users.calls.map((c) => c.method)).toEqual([
			"claim",
			"claim",
			"notifyMatch",
			"notifyMatch",
		])
		expect(rooms.inits).toHaveLength(1)
	})

	test("the user who waited longest is seat A", async () => {
		const { rooms, mm } = await started()
		await mm.join(budi)
		await mm.join(alice)
		expect(rooms.inits[0]?.seats).toEqual({ A: budi, B: alice })
	})

	test("four users make two rooms, in order of arrival", async () => {
		const { users, rooms, mm } = await started()
		for (const userId of [alice, budi, carol, dina]) {
			await mm.join(userId)
		}
		expect(rooms.inits.map((i) => i.seats)).toEqual([
			{ A: alice, B: budi },
			{ A: carol, B: dina },
		])
		expect(users.called("claim")).toHaveLength(4)
	})

	test("a first user whose claim is refused is dropped, and the second stays at the front", async () => {
		const { h, users, rooms, mm } = await started({
			claim: (userId) =>
				userId === alice
					? Effect.fail(new StatusConflict({ current: "idle", wanted: "in_match" }))
					: Effect.void,
		})
		await mm.join(alice)
		await mm.join(budi)
		expect(h.waiting()).toEqual([budi])
		expect(rooms.inits).toEqual([])
		expect(users.called("claim").map((c) => c.userId)).toEqual([alice])
		await mm.join(carol)
		expect(rooms.inits.map((i) => i.seats)).toEqual([{ A: budi, B: carol }])
	})

	test("a second user whose claim is refused is dropped, the first is given back and stays at the front", async () => {
		const { h, users, rooms, mm } = await started({
			claim: (userId) =>
				userId === budi
					? Effect.fail(new StatusConflict({ current: "idle", wanted: "in_match" }))
					: Effect.void,
		})
		await mm.join(alice)
		await mm.join(budi)
		expect(users.called("unclaim")).toEqual([
			{ method: "unclaim", userId: alice, roomId: users.firstRoom(), card: undefined },
		])
		expect(users.called("release")).toEqual([])
		expect(h.waiting()).toEqual([alice])
		expect(rooms.inits).toEqual([])
		await mm.join(carol)
		expect(rooms.inits.map((i) => i.seats)).toEqual([{ A: alice, B: carol }])
	})

	test("a user whose User object does not answer is dropped after the retries, and the other stays", async () => {
		const { h, users, mm } = await started({
			claim: (userId) =>
				userId === alice
					? Effect.fail(new RpcFailed({ target: userId, message: "the User did not answer" }))
					: Effect.void,
		})
		await mm.join(alice)
		await mm.join(budi)
		expect(users.called("claim").map((c) => c.userId)).toEqual([alice, alice, alice])
		expect(h.waiting()).toEqual([budi])
	})
})

describe("a notice that fails", () => {
	test("is tried three times, then logged, and the loop goes on", async () => {
		const users = scriptedUserNs({ failNotify: 3 })
		const rooms = fakeRoomNs()
		const h = matchmakerHarness({ users: users.layer, rooms: rooms.layer })
		const mm = await h.build()
		await mm.join(alice)
		await mm.join(budi)
		expect(users.called("notifyMatch").filter((c) => c.userId === alice)).toHaveLength(3)
		expect(rooms.inits).toHaveLength(1)
		expect(h.waiting()).toEqual([])
	})
})

describe("concurrent joins", () => {
	test("a join during a pairing only adds to the list, and the running loop picks it up", async () => {
		const { h, users, rooms, mm } = await started()
		await mm.join(alice)
		const open = users.hold(alice)
		const pairing = mm.join(budi)
		await pause(10)
		// The loop waits on alice's claim. These joins return at once, and start no second loop.
		await mm.join(carol)
		await mm.join(dina)
		await mm.join(carol)
		expect(h.waiting()).toEqual([alice, budi, carol, dina])
		expect(users.called("claim").map((c) => c.userId)).toEqual([alice])
		open()
		await pairing
		expect(rooms.inits.map((i) => i.seats)).toEqual([
			{ A: alice, B: budi },
			{ A: carol, B: dina },
		])
		const claims = users.called("claim").map((c) => c.userId)
		expect([...claims].sort()).toEqual([alice, budi, carol, dina])
		expect(new Set(users.called("claim").map((c) => c.roomId)).size).toBe(2)
		expect(h.waiting()).toEqual([])
	})
})

describe("when Room.init fails", () => {
	test("it is tried three times with the same arguments, and then the pairing goes through", async () => {
		const { rooms, mm } = await started({ roomFailures: 2 })
		await mm.join(alice)
		await mm.join(budi)
		expect(rooms.inits).toHaveLength(3)
		expect(new Set(rooms.inits.map((i) => JSON.stringify(i))).size).toBe(1)
	})

	test("after the retries both users are released, both leave the list, and the Matchmaker dies", async () => {
		const { h, users, rooms, mm } = await started({ roomFailures: 3 })
		await mm.join(alice)
		const exit = await mm.joinExit(budi)
		expect(Exit.isFailure(exit) && Exit.hasDies(exit)).toBe(true)
		expect(rooms.inits).toHaveLength(3)
		const roomId = users.firstRoom()
		expect(
			users
				.called("release")
				.map((c) => ({ userId: c.userId, roomId: c.roomId }))
				.sort((a, b) => a.userId.localeCompare(b.userId)),
		).toEqual([
			{ userId: alice, roomId },
			{ userId: budi, roomId },
		])
		expect(users.called("notifyMatch")).toEqual([])
		expect(h.waiting()).toEqual([])
	})

	test("a Matchmaker that died pairs again at the next join", async () => {
		const { users, rooms, mm } = await started({ roomFailures: 3 })
		await mm.join(alice)
		await mm.joinExit(budi)
		await mm.join(carol)
		await mm.join(dina)
		expect(rooms.inits.at(-1)?.seats).toEqual({ A: carol, B: dina })
		expect(users.called("notifyMatch")).toHaveLength(2)
	})
})
