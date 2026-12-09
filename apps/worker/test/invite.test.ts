import { describe, expect, test } from "bun:test"
import { customRules, presetRules } from "@damdaman/engine"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type {
	InviteClosedReason,
	InviteId,
	MatchSetup,
	PlayerCard,
	UserId,
} from "@damdaman/protocol"
import { Cause, Exit, Option } from "effect"
import { inviteWorld } from "./invite-fakes.ts"
import { pause } from "./queue-fakes.ts"
import { alice, budi, carol, messages, roomId, setup } from "./room-fakes.ts"
import type { FakeSocket } from "./room-fakes.ts"
import { fakeUserNs, klasik16, memoryFriends, userHarness } from "./user-fakes.ts"
import type { StoredValue } from "../src/services/user-storage.ts"

const server = ServerMsg.cases
const client = ClientMsg.cases
const T0 = 1_700_000_000_000
const MINUTE = 60_000
const ANSWER = 30_000
const queue = { mode: 16 as const, preset: "klasik" as const }

const card = (userId: UserId, name: string): PlayerCard => ({
	userId,
	name,
	avatarUrl: null,
	connected: true,
})
const aliceCard = card(alice, "Alice")
const budiCard = card(budi, "Budi")
const carolCard = card(carol, "Carol")

type World = ReturnType<typeof inviteWorld>
type Player = Awaited<ReturnType<World["start"]>>

/** Alice, Budi and Carol, each with a lobby socket open. */
const lobby = async () => {
	const w = inviteWorld()
	const a = await w.start(alice, "Alice")
	const b = await w.start(budi, "Budi")
	const c = await w.start(carol, "Carol")
	return { w, a, b, c }
}

const invitesOut = (p: Player) =>
	p.h.kv.map.get("invitesOut") as ReadonlyArray<{
		inviteId: InviteId
		to: PlayerCard
		setup: MatchSetup
		expiresAt: number
		status: string
		reason?: string
		match?: { roomId: string; firstSeat: string }
	}>
const invitesIn = (p: Player) =>
	(p.h.kv.map.get("invitesIn") ?? []) as ReadonlyArray<{ inviteId: InviteId }>
const status = (p: Player) => p.h.kv.map.get("status")
const kinds = (socket: FakeSocket) => messages(socket).map((m) => m._tag)
const closedOn = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["invite:closed"])
const foundOn = (socket: FakeSocket) => messages(socket).filter(ServerMsg.guards["match:found"])
const lastLobby = (socket: FakeSocket) =>
	messages(socket).filter(ServerMsg.guards["lobby:status"]).at(-1)
const failure = <E>(exit: Exit.Exit<unknown, E>) =>
	Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none<E>()
/** The reason of an `InviteClosed`, or the tag of any other error. */
const closed = (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
	Option.map(failure(exit), (error) => ("reason" in error ? error.reason : error._tag))
const tagOf = (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
	Option.map(failure(exit), (error) => error._tag)

/** A sends an invite to `to`, and the id of the invite that was stored. */
const send = async (p: Player, to: UserId, s: MatchSetup = setup) => {
	await p.user.send(p.socket, client["invite:send"].make({ to, setup: s }))
	return invitesOut(p).at(-1)!.inviteId
}
const sentTo = (a: Player, invitee: PlayerCard) => send(a, invitee.userId)
const accept = (p: Player, inviteId: InviteId) =>
	p.user.send(p.socket, client["invite:accept"].make({ inviteId }))
const decline = (p: Player, inviteId: InviteId) =>
	p.user.send(p.socket, client["invite:decline"].make({ inviteId }))
const cancel = (p: Player, inviteId: InviteId) =>
	p.user.send(p.socket, client["invite:cancel"].make({ inviteId }))
const join = (p: Player) => p.user.send(p.socket, client["queue:join"].make(queue))

/** Runs a call that retries with `Effect.sleep`: the clock moves in 100 ms steps until it ends. */
const withTime = async <A>(w: World, call: Promise<A>) => {
	let done = false
	const ended = call.finally(() => {
		done = true
	})
	while (!done) {
		await w.clock.advance(100)
		await pause(0)
	}
	return ended
}

describe("invite:send", () => {
	test("idle to inviting with one pending invite to the friend, 30 seconds, the alarm set, every tab told, the friend handed the invite", async () => {
		const { a, b } = await lobby()
		const other = await a.user.connect()
		const inviteId = await send(a, budi)
		const at = T0 + ANSWER
		expect(status(a)).toEqual({ status: "inviting", inviteId })
		expect(invitesOut(a)).toEqual([
			{ inviteId, to: budiCard, setup, expiresAt: at, status: "pending" },
		])
		expect(a.h.kv.map.get("deadlines")).toEqual([{ inviteId, at }])
		expect(a.h.alarm.at()).toEqual(Option.some(at))
		for (const socket of [a.socket, other]) {
			expect(lastLobby(socket)).toEqual(
				server["lobby:status"].make({
					status: "inviting",
					invitesIn: [],
					inviteOut: { inviteId, to: budiCard, setup, expiresAt: at },
				}),
			)
		}
		expect(status(b)).toEqual({ status: "invited" })
		expect(b.h.kv.map.get("invitesIn")).toEqual([
			{ inviteId, from: aliceCard, setup, expiresAt: at },
		])
		expect(kinds(b.socket)).toEqual(["lobby:status", "invite:received", "lobby:status"])
	})

	test("the deadline is 30 seconds from the send, not from the start of the world", async () => {
		const { w, a } = await lobby()
		await w.clock.advance(5000)
		await send(a, budi)
		expect(invitesOut(a)[0]?.expiresAt).toBe(T0 + 5000 + ANSWER)
	})

	test("a setup with custom options is allowed, one that does not fit its mode is a bad message", async () => {
		const custom: MatchSetup = {
			rules: customRules({ mode: 10, mustCapture: true, damPenalty: 1 }),
			preset: "custom",
		}
		const ok = await lobby()
		await send(ok.a, budi, custom)
		expect(invitesOut(ok.a)[0]?.status).toBe("pending")

		const bad: ReadonlyArray<MatchSetup> = [
			{ rules: { ...presetRules("klasik", 16), mustCapture: true }, preset: "klasik" },
			{ rules: presetRules("klasik", 10), preset: "wajib-makan" },
			{ rules: { ...customRules({ mode: 10 }), promotionTarget: "apex" }, preset: "custom" },
		]
		for (const one of bad) {
			const { a } = await lobby()
			await a.user.send(a.socket, client["invite:send"].make({ to: budi, setup: one }))
			expect(messages(a.socket).at(-1)).toEqual(
				server.error.make({ tag: "ParseError", message: "Not a valid lobby message" }),
			)
			expect(a.h.kv.map.has("invitesOut")).toBe(false)
			expect(status(a)).toBeUndefined()
		}
	})

	for (const current of ["queued", "inviting", "invited", "accepting", "in_match"] as const) {
		test(`from ${current} is StatusConflict, and nothing is written or delivered`, async () => {
			const w = inviteWorld()
			const a = await w.start(alice, "Alice", [["status", { status: current }]])
			await w.start(budi, "Budi")
			await a.user.send(a.socket, client["invite:send"].make({ to: budi, setup }))
			expect(messages(a.socket).at(-1)).toEqual(
				server.error.make({
					tag: "StatusConflict",
					message: `That is not possible while you are ${current}`,
				}),
			)
			expect(a.h.kv.map.has("invitesOut")).toBe(false)
			expect(status(a)).toEqual({ status: current })
			expect(w.called("deliverInvite")).toHaveLength(0)
		})
	}

	test("a send to yourself is a NotFriends reply: A stays idle, nothing is stored or delivered", async () => {
		const w = inviteWorld()
		const a = await w.start(alice, "Alice")
		await a.user.send(a.socket, client["invite:send"].make({ to: alice, setup }))
		expect(messages(a.socket).at(-1)).toEqual(
			server.error.make({
				tag: "NotFriends",
				message: "You can only invite a friend. Check your friends list.",
			}),
		)
		expect(a.h.kv.map.has("invitesOut")).toBe(false)
		expect(a.h.alarm.at()).toEqual(Option.none())
		expect(w.called("deliverInvite")).toHaveLength(0)
		expect(lastLobby(a.socket)).toMatchObject({ status: "idle", inviteOut: null })
	})

	test("someone who is not a friend is a NotFriends reply: A stays idle, nothing is stored or delivered", async () => {
		const friends = memoryFriends([])
		const users = fakeUserNs()
		const h = userHarness({
			userId: alice,
			friends: friends.layer,
			users: users.layer,
			profiles: { [alice]: { name: "Alice", avatarUrl: null } },
		})
		const user = await h.build()
		const socket = await user.connect()
		await user.send(socket, client["invite:send"].make({ to: budi, setup }))
		expect(friends.checks).toEqual([[alice, budi]])
		expect(messages(socket).at(-1)).toEqual(
			server.error.make({
				tag: "NotFriends",
				message: "You can only invite a friend. Check your friends list.",
			}),
		)
		expect(lastLobby(socket)).toMatchObject({ status: "idle", inviteOut: null })
		expect(h.kv.map.has("invitesOut")).toBe(false)
		expect(h.kv.map.has("deadlines")).toBe(false)
		expect(h.alarm.at()).toEqual(Option.none())
		expect(users.calls).toEqual([])
	})

	for (const current of ["queued", "inviting", "accepting", "in_match"] as const) {
		test(`a friend who is ${current} closes the invite as busy, and A is idle again`, async () => {
			const w = inviteWorld()
			const a = await w.start(alice, "Alice")
			const b = await w.start(budi, "Budi", [["status", { status: current }]])
			const inviteId = await send(a, budi)
			expect(status(a)).toEqual({ status: "idle" })
			expect(invitesOut(a)[0]).toMatchObject({ status: "cancelled", reason: "busy" })
			expect(closedOn(a.socket)).toEqual([
				server["invite:closed"].make({ inviteId, reason: "busy" }),
			])
			expect(lastLobby(a.socket)).toMatchObject({ status: "idle", inviteOut: null })
			expect(a.h.kv.map.get("deadlines")).toEqual([])
			expect(a.h.alarm.at()).toEqual(Option.none())
			// B never held the invite, so nobody told B anything.
			expect(w.called("closeInvite")).toHaveLength(0)
			expect(invitesIn(b)).toHaveLength(0)
		})
	}

	test("a delivery that fails for good expires the invite, tells B, and A is idle", async () => {
		const { w, a, b } = await lobby()
		w.fail("deliverInvite", 3)
		await withTime(w, send(a, budi))
		expect(w.called("deliverInvite")).toHaveLength(3)
		expect(invitesOut(a)[0]).toMatchObject({ status: "expired", reason: "expired" })
		expect(status(a)).toEqual({ status: "idle" })
		expect(closedOn(a.socket)).toEqual([
			server["invite:closed"].make({ inviteId: invitesOut(a)[0]!.inviteId, reason: "expired" }),
		])
		// B may have got the invite and lost the answer, so B is told too.
		expect(w.called("closeInvite")).toEqual([{ call: "closeInvite", target: budi }])
		expect(invitesIn(b)).toHaveLength(0)
	})

	test("a delivery that works on the second try still hands over one invite", async () => {
		const { w, a, b } = await lobby()
		w.fail("deliverInvite", 1)
		await withTime(w, send(a, budi))
		expect(w.called("deliverInvite")).toHaveLength(2)
		expect(status(a)).toMatchObject({ status: "inviting" })
		expect(invitesIn(b)).toHaveLength(1)
	})

	test("a D1 failure is tried again once, and two in a row close the socket", async () => {
		const retried = userHarness({
			userId: alice,
			profiles: {
				[alice]: { name: "Alice", avatarUrl: null },
				[budi]: { name: "Budi", avatarUrl: null },
			},
			friends: memoryFriends([[alice, budi]], { failFirst: 1 }).layer,
		})
		const user = await retried.build()
		const socket = await user.connect()
		await user.send(socket, client["invite:send"].make({ to: budi, setup }))
		expect(retried.kv.map.get("status")).toMatchObject({ status: "inviting" })

		const failing = userHarness({
			userId: alice,
			profiles: {
				[alice]: { name: "Alice", avatarUrl: null },
				[budi]: { name: "Budi", avatarUrl: null },
			},
			friends: memoryFriends([[alice, budi]], { failFirst: 2 }).layer,
		})
		const down = await failing.build()
		const downSocket = await down.connect()
		// The defect reaches the runtime, which closes the socket first.
		await down
			.send(downSocket, client["invite:send"].make({ to: budi, setup }))
			.catch(() => undefined)
		expect(downSocket.ws.closed).toMatchObject({ code: 1011 })
		expect(failing.kv.map.has("invitesOut")).toBe(false)
	})
})

describe("deliverInvite", () => {
	const invite = (from: PlayerCard) => ({
		inviteId: `iv_${"d".repeat(26)}` as InviteId,
		from,
		setup,
		expiresAt: T0 + MINUTE,
	})

	test("a user who holds invites can receive another, and stays invited", async () => {
		const { b } = await lobby()
		await b.user.deliverInvite(invite(aliceCard))
		await b.user.deliverInvite({
			...invite(carolCard),
			inviteId: `iv_${"e".repeat(26)}` as InviteId,
		})
		expect(invitesIn(b)).toHaveLength(2)
		expect(status(b)).toEqual({ status: "invited" })
	})

	test("a repeat is answered with nothing and sends nothing again", async () => {
		const { b } = await lobby()
		await b.user.deliverInvite(invite(aliceCard))
		const sent = b.socket.ws.sent.length
		await b.user.deliverInvite(invite(aliceCard))
		expect(b.socket.ws.sent).toHaveLength(sent)
		expect(invitesIn(b)).toHaveLength(1)
	})

	for (const current of ["queued", "inviting", "accepting", "in_match"] as const) {
		test(`${current} refuses with Busy`, async () => {
			const w = inviteWorld()
			const b = await w.start(budi, "Budi", [["status", { status: current }]])
			expect(tagOf(await b.user.deliverInviteExit(invite(aliceCard)))).toEqual(Option.some("Busy"))
			expect(status(b)).toEqual({ status: current })
			expect(invitesIn(b)).toHaveLength(0)
		})
	}

	test("a claim that went stale is expired first, so the user can take the invite", async () => {
		const w = inviteWorld()
		const b = await w.start(budi, "Budi", [
			["status", { status: "in_match", roomId, claimedAt: T0 }],
		])
		await w.clock.advance(31_000)
		await b.user.deliverInvite(invite(aliceCard))
		expect(status(b)).toEqual({ status: "invited" })
	})
})

describe("accept", () => {
	test("both users end in_match in the same room, each with the other as the opponent", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await accept(b, inviteId)
		const [init] = w.rooms.inits
		expect(w.rooms.inits).toHaveLength(1)
		expect(init).toMatchObject({ setup, seats: { A: alice, B: budi } })
		const found = server["match:found"]
		expect(foundOn(a.socket)).toEqual([found.make({ roomId: init!.roomId, opponent: budiCard })])
		expect(foundOn(b.socket)).toEqual([found.make({ roomId: init!.roomId, opponent: aliceCard })])
		expect(status(a)).toEqual({ status: "in_match", roomId: init!.roomId, opponent: budiCard })
		expect(status(b)).toEqual({ status: "in_match", roomId: init!.roomId, opponent: aliceCard })
		expect(invitesOut(a)[0]).toMatchObject({
			status: "accepted",
			match: { roomId: init!.roomId, firstSeat: init!.firstSeat },
		})
		expect(invitesIn(b)).toEqual([])
		expect(a.h.kv.map.get("deadlines")).toEqual([])
		expect(a.h.alarm.at()).toEqual(Option.none())
		expect(lastLobby(a.socket)).toMatchObject({ status: "in_match", inviteOut: null })
		expect(lastLobby(b.socket)).toMatchObject({ status: "in_match", invitesIn: [] })
	})

	test("a tab that opens later learns the match from the saved opponent", async () => {
		const { a, b } = await lobby()
		await accept(b, await sentTo(a, budiCard))
		expect(foundOn(await a.user.connect().then((s) => s))).toHaveLength(1)
	})

	test("B is accepting while the call to A waits: queue:join, another accept and a new invite are refused", async () => {
		const { w, a, b, c } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("acceptInvite", alice)
		const pending = accept(b, inviteId)
		await held.reached
		expect(status(b)).toMatchObject({ status: "accepting", inviteId })
		expect(lastLobby(b.socket)).toMatchObject({ status: "invited" })

		await join(b)
		expect(messages(b.socket).at(-1)).toEqual(
			server.error.make({
				tag: "StatusConflict",
				message: "That is not possible while you are accepting",
			}),
		)
		await accept(b, inviteId)
		expect(messages(b.socket).at(-1)).toEqual(
			server.error.make({
				tag: "StatusConflict",
				message: "That is not possible while you are accepting",
			}),
		)
		// Carol's invite to Budi, delivered meanwhile, is refused: Carol's invite closes as busy.
		const carolInvite = await send(c, budi)
		expect(closedOn(c.socket)).toEqual([
			server["invite:closed"].make({ inviteId: carolInvite, reason: "busy" }),
		])
		expect(status(c)).toEqual({ status: "idle" })
		expect(status(b)).toMatchObject({ status: "accepting", inviteId })
		expect(b.h.kv.map.has("queue")).toBe(false)

		held.release()
		await pending
		expect(status(b)).toMatchObject({ status: "in_match" })
		expect(status(a)).toMatchObject({ status: "in_match" })
		expect(w.rooms.inits).toHaveLength(1)
	})

	test("the other invites B held are declined with accepted_elsewhere", async () => {
		const { w, a, b, c } = await lobby()
		const first = await sentTo(a, budiCard)
		const second = await sentTo(c, budiCard)
		expect(invitesIn(b)).toHaveLength(2)
		await accept(b, first)
		expect(status(b)).toMatchObject({ status: "in_match" })
		expect(invitesIn(b)).toEqual([])
		expect(w.called("declineInvite")).toEqual([{ call: "declineInvite", target: carol }])
		expect(status(c)).toEqual({ status: "idle" })
		expect(invitesOut(c)[0]).toMatchObject({ status: "declined", reason: "accepted_elsewhere" })
		expect(closedOn(c.socket)).toEqual([
			server["invite:closed"].make({ inviteId: second, reason: "accepted_elsewhere" }),
		])
	})

	test("an accept after the deadline gets invite:closed with expired, and nobody is in a room", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		// The alarm has not fired: the deadline alone decides.
		await w.clock.advance(ANSWER)
		await accept(b, inviteId)
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
		expect(status(b)).toEqual({ status: "idle" })
		expect(status(a)).toEqual({ status: "idle" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "expired" })
		expect(w.rooms.inits).toHaveLength(0)
		expect(invitesIn(b)).toEqual([])
	})

	test("an accept after the alarm ran gets invite:closed with expired from B's own list", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await w.clock.advance(ANSWER)
		await a.user.alarm()
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
		await accept(b, inviteId)
		expect(closedOn(b.socket).at(-1)).toEqual(
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		)
		expect(status(b)).toEqual({ status: "idle" })
		expect(w.called("acceptInvite")).toHaveLength(0)
		expect(w.rooms.inits).toHaveLength(0)
	})

	test("an accept on its way while the alarm expires the invite: neither is in a room, B hears it once", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("acceptInvite", alice)
		const pending = accept(b, inviteId)
		await held.reached
		await w.clock.advance(ANSWER)
		await a.user.alarm()
		held.release()
		await pending
		expect(status(b)).toEqual({ status: "idle" })
		expect(status(a)).toEqual({ status: "idle" })
		expect(w.rooms.inits).toHaveLength(0)
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
		expect(closedOn(a.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
	})

	test("an accept on its way while A cancels: neither is in a room, and B is told cancelled", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("acceptInvite", alice)
		const pending = accept(b, inviteId)
		await held.reached
		await cancel(a, inviteId)
		held.release()
		await pending
		expect(status(b)).toEqual({ status: "idle" })
		expect(status(a)).toEqual({ status: "idle" })
		expect(w.rooms.inits).toHaveLength(0)
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		])
		expect(invitesOut(a)[0]).toMatchObject({ status: "cancelled" })
	})

	test("an expiry and a cancel while the room starts change nothing: both end in the same room", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("init", "room")
		const pending = accept(b, inviteId)
		await held.reached
		// The row is accepted, and the room is not there yet: A is not in_match, and no tab has heard of it.
		await cancel(a, inviteId)
		await w.clock.advance(ANSWER)
		await a.user.alarm()
		expect(invitesOut(a)[0]?.status).toBe("accepted")
		expect(status(a)).toMatchObject({ status: "inviting", inviteId })
		expect(foundOn(await a.user.connect())).toEqual([])
		expect(foundOn(a.socket)).toEqual([])
		held.release()
		await pending
		const [init] = w.rooms.inits
		expect(status(a)).toMatchObject({ status: "in_match", roomId: init!.roomId })
		expect(status(b)).toMatchObject({ status: "in_match", roomId: init!.roomId })
		expect(w.called("closeInvite")).toHaveLength(0)
	})

	test("acceptInvite is safe to repeat: the same room, and init with the same arguments", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const first = await a.user.acceptInvite(inviteId, budi)
		const again = await a.user.acceptInvite(inviteId, budi)
		expect(again).toEqual(first)
		expect(first.opponent).toEqual(aliceCard)
		// A is in the room, so the room exists: the repeat does not start it again.
		expect(w.rooms.inits).toHaveLength(1)
		expect(foundOn(a.socket)).toHaveLength(1)
		// B was only delivered the invite: acceptInvite alone does not touch B.
		expect(status(b)).toEqual({ status: "invited" })
	})

	test("a repeat that waits behind a slow first call answers once it ended", async () => {
		const { w, a } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("init", "room")
		const first = a.user.acceptInvite(inviteId, budi)
		await held.reached
		const repeat = a.user.acceptInvite(inviteId, budi)
		await pause(5)
		expect(w.called("init")).toHaveLength(1)
		held.release()
		expect(await repeat).toEqual(await first)
	})

	test("acceptInvite from someone who is not the invitee, or for an invite nobody sent, is InviteClosed", async () => {
		const { a } = await lobby()
		const unknown = `iv_${"z".repeat(26)}` as InviteId
		expect(tagOf(await a.user.acceptInviteExit(unknown, budi))).toEqual(Option.some("InviteClosed"))
		const inviteId = await sentTo(a, budiCard)
		expect(tagOf(await a.user.acceptInviteExit(inviteId, carol))).toEqual(
			Option.some("InviteClosed"),
		)
		expect(status(a)).toEqual({ status: "inviting", inviteId })
	})

	test("a room that cannot start cancels the invite: A is idle, B hears cancelled, nobody is in a room", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.fail("init", 3)
		await withTime(w, accept(b, inviteId))
		expect(w.called("init")).toHaveLength(3)
		expect(status(a)).toEqual({ status: "idle" })
		expect(status(b)).toEqual({ status: "idle" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "cancelled", reason: "cancelled" })
		expect(invitesOut(a)[0]?.match).toBeUndefined()
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		])
		expect(closedOn(a.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		])
		expect(foundOn(a.socket)).toEqual([])
		expect(foundOn(b.socket)).toEqual([])
	})

	test("A not answering leaves B accepting, with an error, and the alarm asks again until A answers", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.fail("acceptInvite", 3)
		await withTime(w, accept(b, inviteId))
		expect(w.called("acceptInvite")).toHaveLength(3)
		expect(messages(b.socket).at(-1)).toEqual(
			server.error.make({ tag: "RpcFailed", message: "Another part of the game did not answer" }),
		)
		// B never leaves accepting on a failed call: it still refuses everything.
		expect(status(b)).toMatchObject({ status: "accepting", inviteId, inviter: alice })
		expect(invitesIn(b)).toHaveLength(1)
		await accept(b, inviteId)
		await join(b)
		expect(status(b)).toMatchObject({ status: "accepting" })
		expect(b.h.alarm.at()).toEqual(Option.some(T0 + 10_000 + 200))
		// The alarm before the retry time does nothing.
		await b.user.alarm()
		expect(w.called("acceptInvite")).toHaveLength(3)
		// The retry fails again: B stays accepting and the retry moves.
		w.fail("acceptInvite", 3)
		await w.clock.advance(10_000)
		await withTime(w, b.user.alarm())
		expect(w.called("acceptInvite")).toHaveLength(6)
		expect(status(b)).toMatchObject({ status: "accepting" })
		// A answers.
		await w.clock.advance(10_000)
		await b.user.alarm()
		expect(status(b)).toMatchObject({ status: "in_match" })
		expect(status(a)).toMatchObject({ status: "in_match" })
		expect(w.rooms.inits).toHaveLength(1)
		expect(foundOn(b.socket)).toHaveLength(1)
	})

	test("an invite that no longer exists on B is InviteClosed with expired, and B is not accepting", async () => {
		const { b } = await lobby()
		const unknown = `iv_${"y".repeat(26)}` as InviteId
		await accept(b, unknown)
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId: unknown, reason: "expired" }),
		])
		expect(status(b)).toBeUndefined()
	})

	test("closed while B accepts another of its invites: B goes back to invited, holding the rest", async () => {
		const { w, a, b, c } = await lobby()
		const first = await sentTo(a, budiCard)
		await sentTo(c, budiCard)
		const held = w.hold("acceptInvite", alice)
		const pending = accept(b, first)
		await held.reached
		await cancel(a, first)
		held.release()
		await pending
		expect(status(b)).toEqual({ status: "invited" })
		expect(invitesIn(b)).toHaveLength(1)
	})
})

describe("a reply that A sent and B never got", () => {
	const room = (w: World) => w.rooms.inits[0]!.roomId

	test("B stays accepting, refuses everything, and the alarm learns the room from A", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.loseReply("acceptInvite", 3)
		await withTime(w, accept(b, inviteId))
		expect(w.called("acceptInvite")).toHaveLength(3)
		// A committed: it is in the room with B's seat.
		expect(status(a)).toMatchObject({ status: "in_match", roomId: room(w), opponent: budiCard })
		expect(w.rooms.inits).toHaveLength(1)
		// B still waits for A's word: no queue, no second accept, no new invite.
		expect(status(b)).toMatchObject({ status: "accepting", inviteId })
		await join(b)
		await accept(b, inviteId)
		expect(status(b)).toMatchObject({ status: "accepting", inviteId })
		expect(b.h.kv.map.has("queue")).toBe(false)
		await w.clock.advance(10_000)
		await b.user.alarm()
		expect(status(b)).toEqual({ status: "in_match", roomId: room(w), opponent: aliceCard })
		expect(foundOn(b.socket)).toEqual([
			server["match:found"].make({ roomId: room(w), opponent: aliceCard }),
		])
		expect(b.h.alarm.at()).toEqual(Option.none())
		const sent = b.socket.ws.sent.length
		await b.user.alarm()
		expect(b.socket.ws.sent).toHaveLength(sent)
		expect(w.rooms.inits).toHaveLength(1)
	})

	test("a new invite is refused while B waits", async () => {
		const { w, a, b, c } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.loseReply("acceptInvite", 3)
		await withTime(w, accept(b, inviteId))
		const carolInvite = await send(c, budi)
		expect(closedOn(c.socket)).toEqual([
			server["invite:closed"].make({ inviteId: carolInvite, reason: "busy" }),
		])
		expect(status(b)).toMatchObject({ status: "accepting" })
	})

	test("an object that woke from hibernation mid-accept asks again from its alarm", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.loseReply("acceptInvite", 3)
		await withTime(w, accept(b, inviteId))
		const woken = await b.h.build()
		await w.clock.advance(10_000)
		await woken.alarm()
		expect(status(b)).toMatchObject({ status: "in_match", roomId: room(w) })
	})

	test("a lost InviteClosed leaves B accepting until A says it again, then B drops the invite", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.fail("closeInvite", 3)
		await w.clock.advance(ANSWER)
		await withTime(w, a.user.alarm())
		expect(invitesIn(b)).toHaveLength(1)
		w.loseReply("acceptInvite", 3)
		await withTime(w, accept(b, inviteId))
		expect(status(b)).toMatchObject({ status: "accepting", inviteId })
		expect(closedOn(b.socket)).toEqual([])
		await w.clock.advance(10_000)
		await b.user.alarm()
		expect(status(b)).toEqual({ status: "idle" })
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
		expect(w.rooms.inits).toHaveLength(0)
	})

	test("a retry that comes after A left the room gets InviteClosed, and B never enters the finished room", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.loseReply("acceptInvite", 3)
		await withTime(w, accept(b, inviteId))
		await a.user.release(room(w))
		expect(status(a)).toEqual({ status: "idle" })
		expect(closed(await a.user.acceptInviteExit(inviteId, budi))).toEqual(Option.some("expired"))
		await w.clock.advance(10_000)
		await b.user.alarm()
		expect(status(b)).toEqual({ status: "idle" })
		expect(foundOn(b.socket)).toEqual([])
		expect(closedOn(b.socket)).toHaveLength(1)
	})
})

describe("acceptInvite on A", () => {
	test("a repeat that queues behind a first call whose room cannot start is told the invite is closed", async () => {
		const { w, a } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("init", "room")
		w.fail("init", 3)
		const first = a.user.acceptInviteExit(inviteId, budi)
		await held.reached
		const repeat = a.user.acceptInviteExit(inviteId, budi)
		held.release()
		const [one, two] = await withTime(w, Promise.all([first, repeat]))
		expect(closed(one)).toEqual(Option.some("cancelled"))
		expect(closed(two)).toEqual(Option.some("cancelled"))
		expect(w.called("init")).toHaveLength(3)
		expect(status(a)).toEqual({ status: "idle" })
		expect(foundOn(a.socket)).toEqual([])
	})

	test("an A that woke between the row and the room starts it again, once", async () => {
		const { w, a } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		const held = w.hold("init", "room")
		const first = a.user.acceptInviteExit(inviteId, budi)
		await held.reached
		const woken = await a.h.build()
		expect(Exit.isSuccess(await woken.acceptInviteExit(inviteId, budi))).toBe(true)
		expect(status(a)).toMatchObject({ status: "in_match" })
		held.release()
		await first
		expect(w.rooms.inits).toHaveLength(2)
		expect(w.rooms.inits[1]).toEqual(w.rooms.inits[0])
		expect(foundOn(a.socket)).toHaveLength(1)
	})

	test("an accepted invite is not cancelled, expired or declined: nothing is sent", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await accept(b, inviteId)
		const sent = a.socket.ws.sent.length
		await cancel(a, inviteId)
		await a.user.declineInvite(inviteId, budi, "declined")
		await w.clock.advance(ANSWER)
		await a.user.alarm()
		expect(a.socket.ws.sent).toHaveLength(sent)
		expect(status(a)).toMatchObject({ status: "in_match" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "accepted" })
		expect(invitesOut(a)[0]?.reason).toBeUndefined()
	})
})

describe("closeInvite for the invite B is accepting", () => {
	test("takes B out of accepting: idle with no other invite, invited with another", async () => {
		for (const others of [0, 1]) {
			const { w, a, b, c } = await lobby()
			const first = await sentTo(a, budiCard)
			if (others > 0) {
				await sentTo(c, budiCard)
			}
			const held = w.hold("acceptInvite", alice)
			const pending = accept(b, first)
			await held.reached
			await b.user.closeInvite(first, "cancelled")
			expect(status(b)).toEqual(others > 0 ? { status: "invited" } : { status: "idle" })
			expect(closedOn(b.socket)).toEqual([
				server["invite:closed"].make({ inviteId: first, reason: "cancelled" }),
			])
			held.release()
			await pending
			expect(closedOn(b.socket)).toHaveLength(1)
		}
	})
})

describe("decline", () => {
	test("B drops the invite and is idle, A hears declined and is idle", async () => {
		const { a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await decline(b, inviteId)
		expect(status(b)).toEqual({ status: "idle" })
		expect(invitesIn(b)).toEqual([])
		expect(status(a)).toEqual({ status: "idle" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "declined", reason: "declined" })
		expect(closedOn(a.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "declined" }),
		])
		expect(a.h.alarm.at()).toEqual(Option.none())
	})

	test("B stays invited while another invite remains", async () => {
		const { a, b, c } = await lobby()
		const first = await sentTo(a, budiCard)
		await sentTo(c, budiCard)
		await decline(b, first)
		expect(status(b)).toEqual({ status: "invited" })
		expect(invitesIn(b)).toHaveLength(1)
	})

	test("a repeat is told the invite is closed, and A's declineInvite does nothing twice", async () => {
		const { a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await decline(b, inviteId)
		await decline(b, inviteId)
		expect(messages(b.socket).at(-1)).toEqual(
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		)
		const sent = a.socket.ws.sent.length
		await a.user.declineInvite(inviteId, budi, "declined")
		expect(a.socket.ws.sent).toHaveLength(sent)
	})

	test("declineInvite from a user who is not the invitee does nothing", async () => {
		const { a } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await a.user.declineInvite(inviteId, carol, "declined")
		expect(invitesOut(a)[0]?.status).toBe("pending")
		expect(status(a)).toEqual({ status: "inviting", inviteId })
	})

	test("while accepting, the invite being accepted cannot be declined but another can", async () => {
		const { w, a, b, c } = await lobby()
		const first = await sentTo(a, budiCard)
		const second = await sentTo(c, budiCard)
		const held = w.hold("acceptInvite", alice)
		const pending = accept(b, first)
		await held.reached
		await decline(b, first)
		expect(messages(b.socket).at(-1)).toEqual(
			server.error.make({
				tag: "StatusConflict",
				message: "That is not possible while you are accepting",
			}),
		)
		await decline(b, second)
		expect(status(b)).toMatchObject({ status: "accepting", inviteId: first })
		expect(status(c)).toEqual({ status: "idle" })
		held.release()
		await pending
		expect(status(b)).toMatchObject({ status: "in_match" })
	})
})

describe("cancel", () => {
	test("with an invitee: A is idle, B hears cancelled and is idle", async () => {
		const { a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await cancel(a, inviteId)
		expect(status(a)).toEqual({ status: "idle" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "cancelled", reason: "cancelled" })
		expect(closedOn(a.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		])
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		])
		expect(status(b)).toEqual({ status: "idle" })
		expect(a.h.kv.map.get("deadlines")).toEqual([])
		expect(a.h.alarm.at()).toEqual(Option.none())
	})

	test("a closed or unknown invite gives the sender invite:closed with the reason", async () => {
		const { a } = await lobby()
		const inviteId = await send(a, budi)
		await cancel(a, inviteId)
		await cancel(a, inviteId)
		expect(messages(a.socket).at(-1)).toEqual(
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		)
		const unknown = `iv_${"x".repeat(26)}` as InviteId
		await cancel(a, unknown)
		expect(messages(a.socket).at(-1)).toEqual(
			server["invite:closed"].make({ inviteId: unknown, reason: "expired" }),
		)
	})

	test("a failed closeInvite leaves B's copy, and B's accept then fails with the real reason", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.fail("closeInvite", 3)
		await withTime(w, cancel(a, inviteId))
		expect(invitesIn(b)).toHaveLength(1)
		await accept(b, inviteId)
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "cancelled" }),
		])
		expect(status(b)).toEqual({ status: "idle" })
	})
})

describe("declining a copy that lingers", () => {
	test("B whose closeInvite was lost can still decline it: the copy goes, B is idle, and A is left alone", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		w.fail("closeInvite", 3)
		await w.clock.advance(ANSWER)
		await withTime(w, a.user.alarm())
		// A expired the invite, and B never heard: its copy lingers.
		expect(invitesIn(b)).toHaveLength(1)
		const sent = a.socket.ws.sent.length
		await decline(b, inviteId)
		expect(invitesIn(b)).toEqual([])
		expect(status(b)).toEqual({ status: "idle" })
		expect(lastLobby(b.socket)).toMatchObject({ status: "idle", invitesIn: [] })
		// A's invite was closed already: the decline changes nothing and sends nothing.
		expect(invitesOut(a)[0]).toMatchObject({ status: "expired", reason: "expired" })
		expect(status(a)).toEqual({ status: "idle" })
		expect(a.socket.ws.sent).toHaveLength(sent)
	})

	test("an invite B never held is answered with invite:closed, which the client uses to drop it", async () => {
		const { b } = await lobby()
		const unknown = `iv_${"u".repeat(26)}` as InviteId
		await decline(b, unknown)
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId: unknown, reason: "expired" }),
		])
		expect(status(b)).toBeUndefined()
	})
})

describe("closeInvite", () => {
	test("does nothing for an invite B does not hold, and a repeat does nothing", async () => {
		const { a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await b.user.closeInvite(`iv_${"q".repeat(26)}` as InviteId, "cancelled")
		expect(invitesIn(b)).toHaveLength(1)
		await b.user.closeInvite(inviteId, "cancelled")
		const sent = b.socket.ws.sent.length
		await b.user.closeInvite(inviteId, "cancelled")
		expect(b.socket.ws.sent).toHaveLength(sent)
		expect(status(b)).toEqual({ status: "idle" })
	})
})

describe("the alarm", () => {
	test("an invite expires after 30 seconds: A is idle and hears expired, and B is told", async () => {
		const { w, a, b } = await lobby()
		const inviteId = await sentTo(a, budiCard)
		await w.clock.advance(ANSWER)
		await a.user.alarm()
		expect(status(a)).toEqual({ status: "idle" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "expired", reason: "expired" })
		expect(closedOn(a.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
		expect(a.h.kv.map.get("deadlines")).toEqual([])
		expect(a.h.alarm.at()).toEqual(Option.none())
		expect(closedOn(b.socket)).toEqual([
			server["invite:closed"].make({ inviteId, reason: "expired" }),
		])
		expect(status(b)).toEqual({ status: "idle" })
		expect(invitesIn(b)).toEqual([])
	})

	test("an alarm before the deadline does nothing, and a repeated alarm does nothing twice", async () => {
		const { w, a } = await lobby()
		await send(a, budi)
		await w.clock.advance(ANSWER - 1)
		await a.user.alarm()
		expect(invitesOut(a)[0]?.status).toBe("pending")
		expect(a.h.alarm.at()).toEqual(Option.some(T0 + ANSWER))
		await w.clock.advance(1)
		await a.user.alarm()
		const sent = a.socket.ws.sent.length
		await a.user.alarm()
		expect(a.socket.ws.sent).toHaveLength(sent)
		expect(invitesOut(a)).toHaveLength(1)
	})

	test("a deadline that a crash left stale does not strand the invite: the row decides", async () => {
		const seeded = (at: number, expiresAt: number) => {
			const inviteId = `iv_${"k".repeat(26)}`
			return [
				["status", { status: "inviting", inviteId }],
				[
					"invitesOut",
					[{ inviteId, to: budiCard, setup, expiresAt, status: "pending" }] as StoredValue,
				],
				["deadlines", [{ inviteId, at }] as StoredValue],
			] as const
		}
		// The row expires in 30 seconds, and a 10-minute deadline stayed.
		const late = inviteWorld()
		const a = await late.start(alice, "Alice", seeded(T0 + 10 * MINUTE, T0 + ANSWER))
		await late.start(budi, "Budi")
		await late.clock.advance(10 * MINUTE)
		await a.user.alarm()
		expect(status(a)).toEqual({ status: "idle" })
		expect(invitesOut(a)[0]).toMatchObject({ status: "expired", reason: "expired" })
		expect(a.h.kv.map.get("deadlines")).toEqual([])

		// The new deadline was written and the row was not: the alarm writes the row's own deadline back.
		const early = inviteWorld()
		const b = await early.start(alice, "Alice", seeded(T0 + ANSWER, T0 + 10 * MINUTE))
		await early.start(budi, "Budi")
		await early.clock.advance(ANSWER)
		await b.user.alarm()
		expect(invitesOut(b)[0]?.status).toBe("pending")
		expect(b.h.kv.map.get("deadlines")).toEqual([
			{ inviteId: invitesOut(b)[0]!.inviteId, at: T0 + 10 * MINUTE },
		])
		expect(b.h.alarm.at()).toEqual(Option.some(T0 + 10 * MINUTE))
		await early.clock.advance(10 * MINUTE - ANSWER)
		await b.user.alarm()
		expect(status(b)).toEqual({ status: "idle" })
	})

	test("an invite that was accepted is left alone by a late alarm", async () => {
		const { w, a, b } = await lobby()
		await accept(b, await sentTo(a, budiCard))
		await w.clock.advance(ANSWER)
		await a.user.alarm()
		expect(status(a)).toMatchObject({ status: "in_match" })
		expect(invitesOut(a)[0]?.status).toBe("accepted")
	})

	test("an object woken from hibernation still expires the invite", async () => {
		const { w, a } = await lobby()
		await send(a, budi)
		const woken = await a.h.build()
		await w.clock.advance(10 * MINUTE)
		await woken.alarm()
		expect(status(a)).toEqual({ status: "idle" })
	})

	test("a claim that no notifyMatch follows expires from the alarm at 30 seconds", async () => {
		const w = inviteWorld()
		const a = await w.start(alice, "Alice", [["status", { status: "queued", queue }]])
		await a.user.claim(roomId, klasik16)
		expect(a.h.alarm.at()).toEqual(Option.some(T0 + 30_000))
		await w.clock.advance(30_000)
		await a.user.alarm()
		expect(status(a)).toEqual({ status: "idle" })
		expect(lastLobby(a.socket)).toMatchObject({ status: "idle" })
		expect(a.h.alarm.at()).toEqual(Option.none())
	})

	test("a claim that notifyMatch announced is left alone by the alarm", async () => {
		const w = inviteWorld()
		const a = await w.start(alice, "Alice", [["status", { status: "queued", queue }]])
		await a.user.claim(roomId, klasik16)
		await a.user.notifyMatch(roomId, budiCard)
		await w.clock.advance(30_000)
		await a.user.alarm()
		expect(status(a)).toMatchObject({ status: "in_match", roomId, opponent: budiCard })
		expect(a.h.alarm.at()).toEqual(Option.none())
	})
})

describe("queue:join from invited", () => {
	test("declines every received invite with declined, then queues", async () => {
		const { w, a, b, c } = await lobby()
		const first = await sentTo(a, budiCard)
		const second = await sentTo(c, budiCard)
		await join(b)
		expect(status(b)).toEqual({ status: "queued", queue })
		expect(invitesIn(b)).toEqual([])
		expect(
			w
				.called("declineInvite")
				.map((call) => call.target)
				.sort(),
		).toEqual([alice, carol].sort())
		for (const [inviter, inviteId] of [
			[a, first],
			[c, second],
		] as const) {
			expect(status(inviter)).toEqual({ status: "idle" })
			expect(closedOn(inviter.socket)).toEqual([
				server["invite:closed"].make({ inviteId, reason: "declined" }),
			])
		}
	})

	test("declines that fail are logged, and the queue is joined anyway", async () => {
		const { w, a, b } = await lobby()
		await sentTo(a, budiCard)
		w.fail("declineInvite", 3)
		await withTime(w, join(b))
		expect(status(b)).toEqual({ status: "queued", queue })
		// A's invite waits for its own deadline.
		expect(invitesOut(a)[0]?.status).toBe("pending")
	})
})

describe("pruning", () => {
	const row = (suffix: string, status: string, expiresAt: number) => ({
		inviteId: `iv_${suffix.repeat(26)}` as InviteId,
		to: budiCard,
		setup,
		expiresAt,
		status,
	})

	test("a closed invite is dropped an hour after its expiry, the pending one and the recent ones stay", async () => {
		const w = inviteWorld()
		const old = row("p", "expired", T0 - 61 * MINUTE)
		const recent = row("q", "cancelled", T0 - 30 * MINUTE)
		const pending = row("r", "pending", T0 - 90 * MINUTE)
		const a = await w.start(alice, "Alice", [["invitesOut", [old, recent, pending] as StoredValue]])
		await w.start(budi, "Budi")
		await send(a, budi)
		expect(invitesOut(a).map((one) => one.inviteId)).toEqual([
			recent.inviteId,
			pending.inviteId,
			invitesOut(a).at(-1)!.inviteId,
		])
	})

	test("a copy B still holds an hour after its expiry is dropped when the list is next written", async () => {
		const w = inviteWorld()
		const stale = {
			inviteId: `iv_${"s".repeat(26)}` as InviteId,
			from: aliceCard,
			setup,
			expiresAt: T0 - 61 * MINUTE,
		}
		const b = await w.start(budi, "Budi", [
			["status", { status: "invited" }],
			["invitesIn", [stale] as StoredValue],
		])
		await b.user.deliverInvite({
			inviteId: `iv_${"n".repeat(26)}` as InviteId,
			from: carolCard,
			setup,
			expiresAt: T0 + MINUTE,
		})
		expect(invitesIn(b).map((one) => one.inviteId)).toEqual([`iv_${"n".repeat(26)}` as InviteId])
	})
})

describe("closed reasons", () => {
	test("every reason closes the invite with that reason and a matching status", async () => {
		const reasons: ReadonlyArray<[InviteClosedReason, string]> = [
			["declined", "declined"],
			["expired", "expired"],
			["cancelled", "cancelled"],
			["busy", "cancelled"],
			["accepted_elsewhere", "declined"],
		]
		for (const [reason, rowStatus] of reasons) {
			const { a } = await lobby()
			const inviteId = await sentTo(a, budiCard)
			await a.user.declineInvite(inviteId, budi, reason)
			expect(invitesOut(a)[0]).toMatchObject({ status: rowStatus, reason })
			expect(closedOn(a.socket)).toEqual([server["invite:closed"].make({ inviteId, reason })])
		}
	})
})
