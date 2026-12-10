import { describe, expect, test } from "bun:test"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { InviteId, PlayerCard, RoomId } from "@damdaman/protocol"
import { Cause, Exit, Option } from "effect"
import { BAD_MESSAGE_WINDOW_MS, MAX_BAD_MESSAGES } from "../src/domain/room.ts"
import { mmKey } from "../src/domain/matchmaker-key.ts"
import { StatusConflict } from "../src/domain/user-status.ts"
import type { InternalStatus } from "../src/domain/user-status.ts"
import { alice, budi, messages, roomId, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"
import type { StoredValue } from "../src/services/user-storage.ts"
import { fakeInviteLimiter } from "./rate-limit-fakes.ts"
import { memoryFriends, userHarness } from "./user-fakes.ts"

const server = ServerMsg.cases
const client = ClientMsg.cases
const otherRoom = `rm_${"b".repeat(26)}` as RoomId
const inviteId = `iv_${"a".repeat(26)}` as InviteId
const budiCard: PlayerCard = { userId: budi, name: "Budi", avatarUrl: null, connected: true }

const queue = { mode: 16 as const, preset: "klasik" }
/** The test clock's start: what `claimedAt` holds after a claim at the beginning. */
const claimedAt = 1_700_000_000_000

const status = (
	value: InternalStatus,
	extra: { roomId?: RoomId; opponent?: PlayerCard; queue?: { mode: 10 | 16; preset: string } } = {},
) => ["status", { status: value, ...extra }] as const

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
			to: budiCard,
			setup,
			expiresAt: 1_700_000_060_000,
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

	test("ignores a link invite stored before invites went to friends", async () => {
		const link = { inviteId, to: null, setup, expiresAt: claimedAt }
		const closed = await started([
			["invitesOut", [{ ...link, status: "expired", reason: "expired" }]],
		])
		expect(messages(await closed.user.connect())).toMatchObject([
			{ status: "idle", inviteOut: null },
		])
		// Still pending at the deploy: nothing can answer or cancel it, so the user must not stay `inviting`.
		const pending = await started([
			["status", { status: "inviting", inviteId }],
			["invitesOut", [{ ...link, status: "pending" }]],
		])
		expect(messages(await pending.user.connect())).toMatchObject([
			{ status: "idle", inviteOut: null },
		])
	})

	test("a user who was waiting on a link invite can queue again", async () => {
		const link = { inviteId, to: null, setup, expiresAt: claimedAt, status: "pending" }
		const { h, user } = await started([
			["status", { status: "inviting", inviteId }],
			["invitesOut", [link]],
			["deadlines", [{ inviteId, at: claimedAt }]],
		])
		await user.alarm()
		expect(h.kv.map.get("deadlines")).toEqual([])
		await user.send(await user.connect(), client["queue:join"].make({ mode: 16, preset: "klasik" }))
		expect(h.kv.map.get("status")).toMatchObject({ status: "queued" })
	})

	test("keeps a friend invite stored beside a link invite, and the next write drops the link", async () => {
		const linkId = `iv_${"b".repeat(26)}` as InviteId
		const link = { inviteId: linkId, to: null, setup, expiresAt: claimedAt, status: "expired" }
		const out = { inviteId, to: budiCard, setup, expiresAt: claimedAt + 30_000 }
		const { h, user } = await started([
			["status", { status: "inviting", inviteId }],
			["invitesOut", [link, { ...out, status: "pending" }]],
		])
		const socket = await user.connect()
		expect(messages(socket)).toMatchObject([{ status: "inviting", inviteOut: out }])
		await user.send(socket, client["invite:cancel"].make({ inviteId }))
		expect(h.kv.map.get("invitesOut")).toMatchObject([{ inviteId, status: "cancelled" }])
	})

	test("takes one socket for each tab, and none replaces another", async () => {
		const { h, user } = await started()
		const first = await user.connect()
		const second = await user.connect()
		expect(kinds(first)).toEqual(["lobby:status"])
		expect(kinds(second)).toEqual(["lobby:status"])
		expect(h.sockets.all.every((s) => s.ws.closed === null)).toBe(true)
	})

	test("resends match:found to a tab that opens after the match was announced", async () => {
		const { user } = await started([status("in_match", { roomId, opponent: budiCard })])
		expect(messages(await user.connect())).toEqual([
			server["lobby:status"].make({ status: "in_match", invitesIn: [], inviteOut: null }),
			server["match:found"].make({ roomId, opponent: budiCard }),
		])
	})

	test("sends no match:found for an in_match user who was not told yet, or for any other status", async () => {
		const unannounced = await started([status("in_match", { roomId })])
		expect(kinds(await unannounced.user.connect())).toEqual(["lobby:status"])
		const queued = await started([status("queued", { queue })])
		expect(kinds(await queued.user.connect())).toEqual(["lobby:status"])
	})

	test("a wake from hibernation reads the status from storage", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		const woken = await h.build()
		expect(messages(await woken.connect())).toMatchObject([{ status: "in_match" }])
	})
})

describe("claim", () => {
	test("answers with the user's own card from the stored profile", async () => {
		const { user } = await started([status("queued", { queue })])
		expect(await user.claim(roomId)).toEqual({
			userId: alice,
			name: "Alice",
			avatarUrl: null,
			connected: true,
		})
	})

	test("keeps the queue so that unclaim can restore it", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId, queue, claimedAt })
	})

	test("queued on another Matchmaker, or on none, is StatusConflict, and nothing is written", async () => {
		const { h, user } = await started([status("queued", { queue })])
		const other = mmKey({ mode: 16, preset: "wajib-makan" })
		expect(failure(await user.claimExit(roomId, other))).toEqual(
			Option.some(new StatusConflict({ current: "queued", wanted: "in_match" })),
		)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })

		const unkeyed = await started([status("queued")])
		expect(Exit.isFailure(await unkeyed.user.claimExit(roomId))).toBe(true)
		expect(unkeyed.h.kv.map.get("status")).toEqual({ status: "queued" })
	})

	test("a D1 failure for a user with no stored profile fails the call and changes nothing", async () => {
		const h = userHarness({ profiles: {}, seed: [status("queued", { queue })] })
		const user = await h.build()
		expect(Exit.hasDies(await user.claimExit(roomId))).toBe(true)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
	})

	test("queued to in_match, with the room saved", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId, queue, claimedAt })
	})

	test("every tab gets lobby:status with in_match", async () => {
		const { user } = await started([status("queued", { queue })])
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
		const { h, user } = await started([status("queued", { queue })])
		const socket = await user.connect()
		const first = await user.claimExit(roomId)
		const sent = socket.ws.sent.length
		const again = await user.claimExit(roomId)
		expect(again).toEqual(first)
		expect(Exit.isSuccess(again)).toBe(true)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId, queue, claimedAt })
		expect(socket.ws.sent).toHaveLength(sent)
	})

	test("another room while in_match is StatusConflict", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		expect(failure(await user.claimExit(otherRoom))).toEqual(
			Option.some(new StatusConflict({ current: "in_match", wanted: "in_match" })),
		)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId, queue, claimedAt })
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

describe("a claim that no notifyMatch follows", () => {
	const staleAfter = 30_000

	test("is still in_match 29 seconds later", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		await h.clock.advance(staleAfter - 1000)
		expect(messages(await user.connect())).toMatchObject([{ status: "in_match" }])
		expect(h.kv.map.get("status")).toMatchObject({ status: "in_match", roomId })
	})

	test("is idle 31 seconds later, seen from a new tab, and every open tab is told", async () => {
		const { h, user } = await started([status("queued", { queue })])
		const open = await user.connect()
		await user.claim(roomId)
		await h.clock.advance(staleAfter + 1000)
		const late = await user.connect()
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })
		expect(messages(late)).toEqual([
			server["lobby:status"].make({ status: "idle", invitesIn: [], inviteOut: null }),
		])
		expect(messages(open).at(-1)).toEqual(
			server["lobby:status"].make({ status: "idle", invitesIn: [], inviteOut: null }),
		)
	})

	test("a lobby message after 31 seconds finds the user idle, and so does a new claim", async () => {
		const { h, user } = await started([status("queued", { queue })])
		const socket = await user.connect()
		await user.claim(roomId)
		await h.clock.advance(staleAfter + 1000)
		await user.send(socket, client["invite:cancel"].make({ inviteId }))
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })

		const again = await started([status("queued", { queue })])
		await again.user.claim(roomId)
		await again.h.clock.advance(staleAfter + 1000)
		expect(Exit.isFailure(await again.user.claimExit(otherRoom))).toBe(true)
		expect(again.h.kv.map.get("status")).toEqual({ status: "idle" })
	})

	test("every call that reads the status sees the expiry first: notifyMatch, release, moveRoom and unclaim find idle", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		await h.clock.advance(staleAfter + 1000)
		await user.notifyMatch(roomId, budiCard)
		expect(h.kv.map.get("status")).toEqual({ status: "idle" })

		const other = await started([status("queued", { queue })])
		await other.user.claim(roomId)
		await other.h.clock.advance(staleAfter + 1000)
		await other.user.moveRoom(roomId, otherRoom)
		await other.user.unclaim(roomId)
		await other.user.release(roomId)
		expect(other.h.kv.map.get("status")).toEqual({ status: "idle" })
	})

	test("a match that notifyMatch announced never goes stale", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		await user.notifyMatch(roomId, budiCard)
		await h.clock.advance(10 * staleAfter)
		expect(kinds(await user.connect())).toEqual(["lobby:status", "match:found"])
		expect(h.kv.map.get("status")).toMatchObject({ status: "in_match", roomId })
	})

	test("an in_match user with no claim time is left alone", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		await h.clock.advance(10 * staleAfter)
		await user.connect()
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId })
	})
})

describe("unclaim", () => {
	test("in_match in that room back to queued, with the queue kept, and every tab told", async () => {
		const { h, user } = await started([status("queued", { queue })])
		const socket = await user.connect()
		await user.claim(roomId)
		await user.unclaim(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
		expect(messages(socket).at(-1)).toEqual(
			server["lobby:status"].make({ status: "queued", invitesIn: [], inviteOut: null }),
		)
	})

	test("a repeat, another room, a user in no match, or a user who was told of the match changes nothing", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.claim(roomId)
		await user.unclaim(otherRoom)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId, queue, claimedAt })
		await user.unclaim(roomId)
		await user.unclaim(roomId)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })

		const idle = await started()
		await idle.user.unclaim(roomId)
		expect(idle.h.kv.map.has("status")).toBe(false)

		const told = await started([status("in_match", { roomId, opponent: budiCard })])
		await told.user.unclaim(roomId)
		expect(told.h.kv.map.get("status")).toEqual({
			status: "in_match",
			roomId,
			opponent: budiCard,
		})
	})
})

describe("notifyMatch", () => {
	test("saves the room and the opponent with in_match", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		await user.notifyMatch(roomId, budiCard)
		await user.notifyMatch(roomId, budiCard)
		expect(h.kv.map.get("status")).toEqual({ status: "in_match", roomId, opponent: budiCard })
	})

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
		expect(idle.h.kv.map.has("status")).toBe(false)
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

		const queued = await started([status("queued", { queue })])
		await queued.user.moveRoom(roomId, otherRoom)
		expect(queued.h.kv.map.get("status")).toEqual({ status: "queued", queue })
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

		const queued = await started([status("queued", { queue })])
		await queued.user.release(roomId)
		expect(queued.h.kv.map.get("status")).toEqual({ status: "queued", queue })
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
			await user.send(a, client["room:sync"].make({}))
		}
		expect(messages(a).at(-1)).toEqual(
			server.error.make({ tag: "Unhandled", message: "The lobby does not handle this message" }),
		)
		expect(a.ws.closed).toBeNull()
	})
})

describe("invite:send rate limit", () => {
	const limited = async (options: Parameters<typeof fakeInviteLimiter>[0]) => {
		const inviteLimiter = fakeInviteLimiter(options)
		const h = userHarness({
			inviteLimiter,
			friends: memoryFriends([[alice, budi]]).layer,
			profiles: {
				[alice]: { name: "Alice", avatarUrl: null },
				[budi]: { name: "Budi", avatarUrl: null },
			},
		})
		const user = await h.build()
		return { h, inviteLimiter, user, socket: await user.connect() }
	}
	const sendOne = (user: Awaited<ReturnType<typeof limited>>["user"], socket: FakeSocket) =>
		user.send(socket, client["invite:send"].make({ to: budi, setup }))

	test("over the limit the sender hears RateLimited, nothing is stored, and the socket stays open", async () => {
		const { h, user, socket, inviteLimiter } = await limited({ allow: 0 })
		await sendOne(user, socket)
		expect(messages(socket).at(-1)).toEqual(
			server.error.make({
				tag: "RateLimited",
				message: "You are sending invites too fast. Wait a minute, then try again.",
			}),
		)
		expect(h.kv.map.get("invitesOut")).toBeUndefined()
		expect(socket.ws.closed).toBeNull()
		expect(inviteLimiter.keys).toEqual([alice])
	})

	test("within the limit the invite opens, and a send that gets refused later does not undo it", async () => {
		const { h, user, socket } = await limited({ allow: 1 })
		await sendOne(user, socket)
		expect(h.kv.map.get("status")).toMatchObject({ status: "inviting" })
		await sendOne(user, socket)
		expect(messages(socket).at(-1)).toMatchObject({ tag: "RateLimited" })
		expect(h.kv.map.get("status")).toMatchObject({ status: "inviting" })
	})

	test("a limiter that fails lets the send through", async () => {
		const { h, user, socket } = await limited({ fail: true })
		await sendOne(user, socket)
		expect(h.kv.map.get("status")).toMatchObject({ status: "inviting" })
	})
})

describe("stored data", () => {
	test("a status that does not decode dies", async () => {
		const { user } = await started([["status", { status: "sleeping" }]])
		expect(Exit.hasDies(await user.claimExit(roomId))).toBe(true)
	})
})

describe("friendsChanged", () => {
	test("sends friends:changed to every tab, and changes no status", async () => {
		const { user } = await started()
		const first = await user.connect()
		const second = await user.connect()
		await user.friendsChanged()
		for (const socket of [first, second]) {
			expect(messages(socket).at(-1)).toEqual(server["friends:changed"].make({}))
			expect(kinds(socket)).toEqual(["lobby:status", "friends:changed"])
		}
	})

	test("a repeat sends it again and is harmless, and with no tab open it does nothing", async () => {
		const { user } = await started()
		await user.friendsChanged()
		const socket = await user.connect()
		await user.friendsChanged()
		await user.friendsChanged()
		expect(kinds(socket)).toEqual(["lobby:status", "friends:changed", "friends:changed"])
	})
})

describe("presence", () => {
	test("reads the stored status and the open sockets", async () => {
		const idle = await started()
		expect(await idle.user.presence()).toEqual({ presence: "offline", invitable: false })
		const socket = await idle.user.connect()
		expect(await idle.user.presence()).toEqual({ presence: "online", invitable: true })
		const busy = await started([status("queued", { queue })])
		await busy.user.connect()
		expect(await busy.user.presence()).toEqual({ presence: "online", invitable: false })
		const playing = await started([status("in_match", { roomId, opponent: budiCard })])
		await playing.user.connect()
		expect(await playing.user.presence()).toEqual({ presence: "in_match", invitable: false })
		// A closed socket is not listed, so the last tab closing makes the user offline.
		socket.ws.closed = { code: 1000, reason: "bye" }
		expect(await idle.user.presence()).toEqual({ presence: "offline", invitable: false })
	})

	test("writes nothing, sends nothing, and a repeat answers the same", async () => {
		const { h, user } = await started([status("invited")])
		const socket = await user.connect()
		const before = structuredClone(Object.fromEntries(h.kv.map))
		const first = await user.presence()
		expect(await user.presence()).toEqual(first)
		expect(first).toEqual({ presence: "online", invitable: true })
		expect(Object.fromEntries(h.kv.map)).toEqual(before)
		expect(kinds(socket)).toEqual(["lobby:status"])
	})
})
