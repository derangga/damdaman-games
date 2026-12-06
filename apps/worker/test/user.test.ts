import { describe, expect, test } from "bun:test"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { InviteId, PlayerCard, RoomId } from "@damdaman/protocol"
import { Cause, Exit, Option } from "effect"
import { BAD_MESSAGE_WINDOW_MS, MAX_BAD_MESSAGES } from "../src/domain/room.ts"
import { StatusConflict } from "../src/domain/user-status.ts"
import type { InternalStatus } from "../src/domain/user-status.ts"
import { alice, budi, messages, roomId, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"
import type { StoredValue } from "../src/services/user-storage.ts"
import { userHarness } from "./user-fakes.ts"

const server = ServerMsg.cases
const client = ClientMsg.cases
const otherRoom = `rm_${"b".repeat(26)}` as RoomId
const inviteId = `iv_${"a".repeat(26)}` as InviteId
const budiCard: PlayerCard = { userId: budi, name: "Budi", avatarUrl: null, connected: true }

const status = (value: InternalStatus, extra: { roomId?: RoomId } = {}) =>
	["status", { status: value, ...extra }] as const

const started = async (seed: ReadonlyArray<readonly [string, StoredValue]> = []) => {
	const h = userHarness({ seed, profiles: { [alice]: { name: "Alice", avatarUrl: null } } })
	return { h, user: await h.build() }
}

const kinds = (socket: FakeSocket) => messages(socket).map((m) => m._tag)

const failure = <E>(exit: Exit.Exit<unknown, E>) =>
	Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none<E>()

describe("the lobby socket", () => {
	test("sends lobby:status at once: idle, no invites", async () => {
		const { user } = await started()
		const socket = await user.connect()
		expect(messages(socket)).toEqual([
			server["lobby:status"].make({ status: "idle", invitesIn: [], inviteOut: null }),
		])
		expect(socket.ws.closed).toBeNull()
	})

	test("shows accepting as invited", async () => {
		const { user } = await started([status("accepting")])
		expect(messages(await user.connect())).toMatchObject([{ status: "invited" }])
	})

	test("shows the invites stored, and inviteOut only while one is pending", async () => {
		const out = {
			inviteId,
			to: null,
			setup,
			expiresAt: 1_700_000_600_000,
		}
		const from = { userId: budi, name: "Budi", avatarUrl: null, connected: false }
		const invitesIn = [{ inviteId, from, setup, expiresAt: 1_700_000_060_000 }]
		const pending = await started([
			status("inviting"),
			["invitesOut", [{ ...out, status: "pending" }]],
			["invitesIn", invitesIn],
		])
		expect(messages(await pending.user.connect())).toEqual([
			server["lobby:status"].make({ status: "inviting", invitesIn, inviteOut: out }),
		])
		const closed = await started([["invitesOut", [{ ...out, status: "cancelled" }]]])
		expect(messages(await closed.user.connect())).toMatchObject([{ inviteOut: null }])
	})

	test("takes one socket for each tab, and none replaces another", async () => {
		const { h, user } = await started()
		const first = await user.connect()
		const second = await user.connect()
		expect(kinds(first)).toEqual(["lobby:status"])
		expect(kinds(second)).toEqual(["lobby:status"])
		expect(h.sockets.all.every((s) => s.ws.closed === null)).toBe(true)
	})

	test("a wake from hibernation reads the status from storage", async () => {
		const { h, user } = await started([status("queued")])
		await user.claim(roomId)
		const woken = await h.build()
		expect(messages(await woken.connect())).toMatchObject([{ status: "in_match" }])
	})
})

describe("claim", () => {
	test("queued to in_match, with the room saved", async () => {
		const { h, user } = await started([status("queued")])
		await user.claim(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId })
	})

	test("every tab gets lobby:status with in_match", async () => {
		const { user } = await started([status("queued")])
		const first = await user.connect()
		const second = await user.connect()
		await user.claim(roomId)
		for (const socket of [first, second]) {
			expect(messages(socket).at(-1)).toEqual(
				server["lobby:status"].make({ status: "in_match", invitesIn: [], inviteOut: null }),
			)
		}
	})

	test("a repeat for the same room gives the same answer, changes nothing and sends nothing", async () => {
		const { h, user } = await started([status("queued")])
		const socket = await user.connect()
		const first = await user.claimExit(roomId)
		const sent = socket.ws.sent.length
		const again = await user.claimExit(roomId)
		expect(again).toEqual(first)
		expect(Exit.isSuccess(again)).toBe(true)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId })
		expect(socket.ws.sent).toHaveLength(sent)
	})

	test("another room while in_match is StatusConflict", async () => {
		const { h, user } = await started([status("queued")])
		await user.claim(roomId)
		expect(failure(await user.claimExit(otherRoom))).toEqual(
			Option.some(new StatusConflict({ current: "in_match", wanted: "in_match" })),
		)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId })
	})

	test("a user who left the queue refuses, and nothing is written", async () => {
		const { h, user } = await started()
		expect(failure(await user.claimExit(roomId))).toEqual(
			Option.some(new StatusConflict({ current: "idle", wanted: "in_match" })),
		)
		expect(h.kv.map.has("status")).toBe(false)
	})

	for (const current of ["invited", "accepting", "inviting"] as const) {
		test(`${current} refuses`, async () => {
			const { user } = await started([status(current)])
			expect(failure(await user.claimExit(roomId))).toEqual(
				Option.some(new StatusConflict({ current, wanted: "in_match" })),
			)
		})
	}
})

describe("notifyMatch", () => {
	test("sends match:found to every tab of a user in that match", async () => {
		const { user } = await started([status("in_match", { roomId })])
		const first = await user.connect()
		const second = await user.connect()
		await user.notifyMatch(roomId, budiCard)
		for (const socket of [first, second]) {
			expect(messages(socket).at(-1)).toEqual(
				server["match:found"].make({ roomId, opponent: budiCard }),
			)
		}
	})

	test("does nothing for another room, or for a user who is not in a match", async () => {
		const inMatch = await started([status("in_match", { roomId })])
		const socket = await inMatch.user.connect()
		await inMatch.user.notifyMatch(otherRoom, budiCard)
		expect(kinds(socket)).toEqual(["lobby:status"])

		const idle = await started()
		const idleSocket = await idle.user.connect()
		await idle.user.notifyMatch(roomId, budiCard)
		expect(kinds(idleSocket)).toEqual(["lobby:status"])
	})
})

describe("moveRoom", () => {
	test("moves a user in the old room to the new one", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		await user.moveRoom(roomId, otherRoom)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId: otherRoom })
	})

	test("a repeat finds the new room and changes nothing", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		await user.moveRoom(roomId, otherRoom)
		await user.moveRoom(roomId, otherRoom)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId: otherRoom })
	})

	test("does nothing for a user in another room, or in no match", async () => {
		const elsewhere = await started([status("in_match", { roomId: otherRoom })])
		await elsewhere.user.moveRoom(roomId, otherRoom)
		await elsewhere.user.moveRoom(roomId, roomId)
		expect(elsewhere.h.kv.map.get("status")).toEqual({ status: "in_match", roomId: otherRoom })

		const queued = await started([status("queued")])
		await queued.user.moveRoom(roomId, otherRoom)
		expect(queued.h.kv.map.get("status")).toEqual({ status: "queued" })
	})
})

describe("release", () => {
	test("in_match in that room to idle, and every tab gets lobby:status", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		const first = await user.connect()
		const second = await user.connect()
		await user.release(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
		for (const socket of [first, second]) {
			expect(messages(socket).at(-1)).toEqual(
				server["lobby:status"].make({ status: "idle", invitesIn: [], inviteOut: null }),
			)
		}
	})

	test("a repeat gives the same answer and sends nothing again", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		const socket = await user.connect()
		await user.release(roomId)
		const once = { stored: h.kv.map.get("status"), sent: socket.ws.sent.length }
		await user.release(roomId)
		expect({ stored: h.kv.map.get("status"), sent: socket.ws.sent.length }).toEqual(once)
	})

	test("does nothing for a user in another room, or in no match", async () => {
		const elsewhere = await started([status("in_match", { roomId: otherRoom })])
		const socket = await elsewhere.user.connect()
		await elsewhere.user.release(roomId)
		expect(elsewhere.h.kv.map.get("status")).toEqual({ status: "in_match", roomId: otherRoom })
		expect(kinds(socket)).toEqual(["lobby:status"])

		const queued = await started([status("queued")])
		await queued.user.release(roomId)
		expect(queued.h.kv.map.get("status")).toEqual({ status: "queued" })
	})

	test("a user released after a rematch move is released from the new room only", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		await user.moveRoom(roomId, otherRoom)
		await user.release(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId: otherRoom })
		await user.release(otherRoom)
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
	})
})

describe("the profile", () => {
	const ada = { name: "Ada", avatarUrl: "https://example.com/ada.png" }

	test("setProfile saves the copy, and refreshes an older one", async () => {
		const { h, user } = await started()
		await user.setProfile({ name: "Old", avatarUrl: null })
		await user.setProfile(ada)
		expect(h.kv.map.get("profile")).toEqual(ada)
		expect(await user.profile()).toEqual(ada)
		expect(h.profiles.loads).toEqual([])
	})

	test("a user with no copy loads it from D1 once and keeps it", async () => {
		const { h, user } = await started()
		expect(await user.profile()).toEqual({ name: "Alice", avatarUrl: null })
		expect(await user.profile()).toEqual({ name: "Alice", avatarUrl: null })
		expect(h.profiles.loads).toEqual([alice])
		expect(h.kv.map.get("profile")).toEqual({ name: "Alice", avatarUrl: null })
	})

	test("a D1 failure fails the call and saves nothing", async () => {
		const h = userHarness({ profiles: {} })
		const user = await h.build()
		expect(Option.map(failure(await user.profileExit()), (error) => error._tag)).toEqual(
			Option.some("D1Failed"),
		)
		expect(h.kv.map.has("profile")).toBe(false)
	})
})

describe("lobby messages", () => {
	test("a message that does not decode gets an error to the sender only", async () => {
		const { user } = await started()
		const a = await user.connect()
		const b = await user.connect()
		await user.sendFrame(a, "not json")
		await user.sendFrame(a, '{"_tag":"nope"}')
		expect(messages(a).slice(1)).toEqual(
			Array.from({ length: 2 }, () =>
				server.error.make({ tag: "ParseError", message: "Not a valid lobby message" }),
			),
		)
		expect(kinds(b)).toEqual(["lobby:status"])
		expect(a.ws.closed).toBeNull()
	})

	test("a binary frame is decoded like a text one", async () => {
		const { user } = await started()
		const a = await user.connect()
		await user.sendFrame(a, new TextEncoder().encode("nope").buffer)
		expect(messages(a).at(-1)).toEqual(
			server.error.make({ tag: "ParseError", message: "Not a valid lobby message" }),
		)
	})

	test("1008: the 10th bad message in one minute closes the socket, after its reply", async () => {
		const { user } = await started()
		const a = await user.connect()
		for (let i = 1; i < MAX_BAD_MESSAGES; i++) {
			await user.sendFrame(a, "nope")
		}
		expect(a.ws.closed).toBeNull()
		await user.sendFrame(a, "nope")
		expect(a.ws.closed).toEqual({ code: 1008, reason: "too many bad messages" })
		expect(messages(a).filter(ServerMsg.guards.error)).toHaveLength(MAX_BAD_MESSAGES)
	})

	test("1008 counts a rolling minute, and for each socket", async () => {
		const { h, user } = await started()
		const slow = await user.connect()
		for (let i = 0; i < MAX_BAD_MESSAGES * 3; i++) {
			await user.sendFrame(slow, "nope")
			await h.clock.advance(BAD_MESSAGE_WINDOW_MS / 5)
		}
		expect(slow.ws.closed).toBeNull()

		const fast = await user.connect()
		const other = await user.connect()
		for (let i = 0; i < MAX_BAD_MESSAGES; i++) {
			await user.sendFrame(fast, "nope")
		}
		expect(fast.ws.closed?.code).toBe(1008)
		expect(other.ws.closed).toBeNull()
	})

	test("a message that decodes but has no handler yet gets error Unhandled, and is not a bad message", async () => {
		const { user } = await started()
		const a = await user.connect()
		for (let i = 0; i < MAX_BAD_MESSAGES; i++) {
			await user.send(a, client["queue:leave"].make({}))
		}
		expect(messages(a).at(-1)).toEqual(
			server.error.make({ tag: "Unhandled", message: "The lobby does not handle this message" }),
		)
		expect(a.ws.closed).toBeNull()
	})
})

describe("stored data", () => {
	test("a status that does not decode dies", async () => {
		const { user } = await started([["status", { status: "sleeping" }]])
		expect(Exit.hasDies(await user.claimExit(roomId))).toBe(true)
	})
})
