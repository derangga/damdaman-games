import { describe, expect, test } from "bun:test"
import type { InviteId, PlayerCard, RoomId } from "@damdaman/protocol"
import { Cause, Effect, Exit, Layer, Option } from "effect"
import { InMatch, StatusConflict } from "../src/domain/user-status.ts"
import type { InternalStatus } from "../src/domain/user-status.ts"
import { MatchmakerNs } from "../src/services/matchmaker-ns.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import type { StoredValue } from "../src/services/user-storage.ts"
import { alice, budi, roomId, setup } from "./room-fakes.ts"
import { fakeMatchmakerNs, fakeUserNs, klasik16, userHarness } from "./user-fakes.ts"

const queue = { mode: 16 as const, preset: "klasik" }
const inviteId = `iv_${"a".repeat(26)}` as InviteId
const budiCard: PlayerCard = { userId: budi, name: "Budi", avatarUrl: null, connected: true }
const held = { inviteId, from: budiCard, setup, expiresAt: 1_700_000_060_000 }

const status = (
	value: InternalStatus,
	extra: { roomId?: RoomId; inviteId?: InviteId; queue?: typeof queue } = {},
) => ["status", { status: value, ...extra }] as const

const started = async (
	seed: ReadonlyArray<readonly [string, StoredValue]>,
	options: { matchmaker?: ReturnType<typeof fakeMatchmakerNs> } = {},
) => {
	const matchmaker = options.matchmaker ?? fakeMatchmakerNs()
	const users = fakeUserNs()
	const h = userHarness({
		seed,
		matchmaker: matchmaker.layer,
		users: users.layer,
		profiles: { [alice]: { name: "Alice", avatarUrl: null } },
	})
	return { h, user: await h.build(), matchmaker, users }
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
		await Bun.sleep(0)
	}
	return ended
}

const failure = <E>(exit: Exit.Exit<unknown, E>) =>
	Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none<E>()

describe("checkClosable", () => {
	for (const current of ["in_match", "accepting"] as const) {
		test(`${current} fails InMatch`, async () => {
			const { user } = await started([status(current)])
			expect(failure(await user.checkClosableExit())).toEqual(Option.some(new InMatch({ current })))
		})
	}

	for (const current of ["idle", "queued", "inviting", "invited"] as const) {
		test(`${current} succeeds and changes nothing`, async () => {
			const { h, user } = await started([status(current, { queue })])
			const before = structuredClone([...h.kv.map])
			expect(Exit.isSuccess(await user.checkClosableExit())).toBe(true)
			expect([...h.kv.map]).toEqual(before)
		})
	}

	test("a stale claim has expired to idle", async () => {
		const { h, user } = await started([status("in_match", { roomId })])
		// A claim with no saved opponent, 31 seconds old.
		h.kv.map.set("status", { status: "in_match", roomId, claimedAt: 1_700_000_000_000 - 31_000 })
		expect(Exit.isSuccess(await user.checkClosableExit())).toBe(true)
	})
})

describe("closeAccount", () => {
	test("in_match and accepting fail InMatch and change nothing", async () => {
		for (const current of ["in_match", "accepting"] as const) {
			const { h, user } = await started([status(current)])
			const socket = await h.build().then((u) => u.connect())
			const before = structuredClone([...h.kv.map])
			expect(failure(await user.closeAccountExit())).toEqual(Option.some(new InMatch({ current })))
			expect([...h.kv.map]).toEqual(before)
			expect(socket.ws.closed).toBeNull()
		}
	})

	test("idle: closes every socket with 1000, removes the alarm and empties the storage", async () => {
		const { h, user } = await started([["profile", { name: "Alice", avatarUrl: null }]])
		const tabs = [await user.connect(), await user.connect()]
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		for (const tab of tabs) {
			expect(tab.ws.closed).toEqual({ code: 1000, reason: "account closed" })
		}
		expect(h.alarm.at()).toEqual(Option.none())
		expect(h.kv.map.size).toBe(0)
	})

	test("queued: leaves the Matchmaker, then empties the storage", async () => {
		const { h, user, matchmaker } = await started([status("queued", { queue })])
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		expect(matchmaker.calls).toEqual([{ method: "leave", key: klasik16, userId: alice }])
		expect(h.kv.map.size).toBe(0)
	})

	test("queued: a claim that lands while leave waits fails InMatch and keeps the storage", async () => {
		let claimNow = () => {}
		const claiming = {
			calls: [] as ReturnType<typeof fakeMatchmakerNs>["calls"],
			layer: Layer.succeed(MatchmakerNs, {
				join: () => Effect.void,
				leave: () => Effect.sync(() => claimNow()),
			}),
		}
		const { h, user } = await started([status("queued", { queue })], { matchmaker: claiming })
		claimNow = () => h.kv.map.set("status", { status: "in_match", roomId, opponent: budiCard })
		const exit = await user.closeAccountExit()
		expect(failure(exit)).toEqual(Option.some(new InMatch({ current: "in_match" })))
		expect(h.kv.map.get("status")).toMatchObject({ status: "in_match", roomId })
	})

	test("queued: every socket is closed before the Matchmaker is called", async () => {
		let closedAtLeave: Array<boolean> = []
		let tabs: ReadonlyArray<{ ws: { closed: unknown } }> = []
		const ordering = {
			calls: [] as ReturnType<typeof fakeMatchmakerNs>["calls"],
			layer: Layer.succeed(MatchmakerNs, {
				join: () => Effect.void,
				leave: () =>
					Effect.sync(() => {
						closedAtLeave = tabs.map((tab) => tab.ws.closed !== null)
					}),
			}),
		}
		const { user } = await started([status("queued", { queue })], { matchmaker: ordering })
		tabs = [await user.connect(), await user.connect()]
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		expect(closedAtLeave).toEqual([true, true])
	})

	test("queued: a Matchmaker that never answers fails RpcFailed and keeps the storage", async () => {
		// The first call and its two retries fail.
		const { h, user, matchmaker } = await started([status("queued", { queue })], {
			matchmaker: fakeMatchmakerNs({ failFirst: 3 }),
		})
		const socket = await user.connect()
		const exit = await withTime(h, user.closeAccountExit())
		expect(failure(exit)).toEqual(
			Option.some(new RpcFailed({ target: klasik16, message: "the Matchmaker did not answer" })),
		)
		expect(matchmaker.calls).toHaveLength(3)
		expect(h.kv.map.get("status")).toEqual({ status: "queued", queue })
		expect(socket.ws.closed).toEqual({ code: 1000, reason: "account closed" })
		// The caller tries again, and the Matchmaker answers.
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		expect(h.kv.map.size).toBe(0)
	})

	test("inviting: cancels the invite and tells the invitee", async () => {
		const out = { inviteId, to: budiCard, setup, expiresAt: 1_700_000_600_000, status: "pending" }
		const { h, user, users } = await started([
			status("inviting", { inviteId }),
			["invitesOut", [out]],
		])
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		expect(users.calls).toEqual([
			{ method: "closeInvite", userId: budi, args: [inviteId, "cancelled"] },
		])
		expect(h.kv.map.size).toBe(0)
	})

	test("invited: declines every invite it holds", async () => {
		const { h, user, users } = await started([status("invited"), ["invitesIn", [held]]])
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		expect(users.calls).toEqual([
			{ method: "declineInvite", userId: budi, args: [inviteId, alice, "declined"] },
		])
		expect(h.kv.map.size).toBe(0)
	})

	test("a repeat finds idle and does nothing more", async () => {
		const { h, user, matchmaker } = await started([status("queued", { queue })])
		await user.closeAccountExit()
		expect(Exit.isSuccess(await user.closeAccountExit())).toBe(true)
		expect(matchmaker.calls).toHaveLength(1)
		expect(h.kv.map.size).toBe(0)
	})
})

describe("a claim on a deleted user", () => {
	test("fails StatusConflict before it loads the profile, so nothing is written", async () => {
		const { h, user } = await started([status("queued", { queue })])
		await user.closeAccountExit()
		expect(failure(await user.claimExit(roomId))).toEqual(
			Option.some(new StatusConflict({ current: "idle", wanted: "in_match" })),
		)
		expect(h.profiles.loads).toEqual([])
		expect(h.kv.map.size).toBe(0)
	})
})
