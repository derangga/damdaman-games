import { describe, expect, test } from "bun:test"
import { OPENING_MS } from "@damdaman/protocol"
import { Option } from "effect"
import {
	CLEANUP_RETRY_MS,
	CLEANUP_SECONDS,
	CLOSE,
	OUTBOX_BACKOFF_MAX_MS,
	outboxBackoff,
	REMATCH_SECONDS,
	RELEASE_RETRY_MS,
} from "../src/domain/room.ts"
import { alice, budi, roomHarness, roomId } from "./room-fakes.ts"

const SECOND = 1000

type Harness = ReturnType<typeof roomHarness>

/** Both seats connected, then the turn deadline passes and the alarm ends the match: B wins by timeout. */
const ended = async (options: Parameters<typeof roomHarness>[0] = {}) => {
	const h = roomHarness(options)
	const room = await h.build()
	await room.init()
	await room.connect(alice)
	await room.connect(budi)
	await h.clock.advance(OPENING_MS + 30 * SECOND)
	const setsBefore = h.alarm.sets.length
	await room.alarm()
	return { h, room, endedAt: h.clock.now, setsBefore }
}

const matches = (h: Harness) =>
	h.d1.sqlite
		.query("SELECT room_id, result, winner_seat, reason, turns, ended_at FROM matches")
		.all()
const players = (h: Harness) =>
	h.d1.sqlite
		.query("SELECT user_id, seat, outcome, ended_at FROM match_players ORDER BY seat")
		.all()
const outbox = (h: Harness) =>
	h.sqlite.query("SELECT attempts FROM outbox").all() as Array<{ attempts: number }>
const deadline = (h: Harness, kind: string) =>
	(
		h.sqlite.query("SELECT at FROM deadlines WHERE kind = ?").all(kind) as Array<{ at: number }>
	).map((row) => row.at)
const status = (h: Harness) =>
	(h.sqlite.query("SELECT status FROM meta").get() as { status: string }).status
/** The rows of `meta`: one while the room exists, none after the cleanup emptied the storage. */
const metaRows = (h: Harness) => h.sqlite.query("SELECT * FROM meta").all()
const released = (h: Harness) =>
	h.users.calls.filter((call) => call.method === "release").map((call) => call.userId)

describe("the match history write", () => {
	test("goes to D1 at once: one matches row, two match_players rows, an empty outbox", async () => {
		const { h, endedAt } = await ended()
		expect(matches(h)).toEqual([
			{
				room_id: roomId,
				result: "win",
				winner_seat: "B",
				reason: "timeout",
				turns: 0,
				ended_at: endedAt,
			},
		])
		expect(players(h)).toEqual([
			{ user_id: alice, seat: "A", outcome: "loss", ended_at: endedAt },
			{ user_id: budi, seat: "B", outcome: "win", ended_at: endedAt },
		])
		expect(outbox(h)).toEqual([])
		expect(deadline(h, "outbox")).toEqual([])
	})

	test("an aborted match has no winner and no reason, and both players aborted", async () => {
		const h = roomHarness()
		const room = await h.build()
		await room.init()
		await h.clock.advance(30 * SECOND)
		await room.alarm()
		expect(matches(h)).toMatchObject([{ result: "aborted", winner_seat: null, reason: null }])
		expect(players(h)).toMatchObject([{ outcome: "aborted" }, { outcome: "aborted" }])
	})

	test("the first outbox deadline is one backoff step ahead, so the alarm does not race the inline write", async () => {
		const { h, endedAt, setsBefore } = await ended()
		const sets = h.alarm.sets.slice(setsBefore)
		expect(sets).toContainEqual(Option.some(endedAt + outboxBackoff(0)))
		expect(sets).not.toContainEqual(Option.some(endedAt))
	})

	test("a failed write is kept and retried with a doubling backoff until it lands, with no duplicate", async () => {
		const { h, room, endedAt } = await ended({ failD1: 3 })
		// The first try, at the end of the match, failed.
		expect(matches(h)).toEqual([])
		expect(outbox(h)).toEqual([{ attempts: 1 }])
		expect(deadline(h, "outbox")).toEqual([endedAt + outboxBackoff(0)])

		// An alarm before the time changes nothing.
		await h.clock.advance(5 * SECOND)
		await room.alarm()
		expect(outbox(h)).toEqual([{ attempts: 1 }])

		// Two more failures, each waiting twice as long as the one before.
		await h.clock.advance(5 * SECOND)
		await room.alarm()
		expect(outbox(h)).toEqual([{ attempts: 2 }])
		expect(deadline(h, "outbox")).toEqual([h.clock.now + outboxBackoff(1)])
		await h.clock.advance(outboxBackoff(1))
		await room.alarm()
		expect(outbox(h)).toEqual([{ attempts: 3 }])
		expect(deadline(h, "outbox")).toEqual([h.clock.now + outboxBackoff(2)])
		expect(matches(h)).toEqual([])

		// The next try lands.
		await h.clock.advance(outboxBackoff(2))
		await room.alarm()
		expect(matches(h)).toHaveLength(1)
		expect(players(h)).toHaveLength(2)
		expect(outbox(h)).toEqual([])
		expect(deadline(h, "outbox")).toEqual([])
	})

	test("a write that is repeated after it landed adds nothing", async () => {
		const { h, room } = await ended({ failD1: 1 })
		// The first try failed, and the retry lands.
		const [row] = h.sqlite.query("SELECT summary FROM outbox").all() as Array<{ summary: string }>
		expect(row).toBeDefined()
		await h.clock.advance(outboxBackoff(0))
		await room.alarm()
		expect(matches(h)).toHaveLength(1)
		// The outbox row comes back, as if the delete after the write had been lost, and the alarm writes again.
		h.sqlite.query("INSERT INTO outbox (room_id, summary) VALUES (?, ?)").run(roomId, row!.summary)
		h.sqlite
			.query("INSERT INTO deadlines (kind, seat, at) VALUES ('outbox', '', ?)")
			.run(h.clock.now)
		await room.alarm()
		expect(matches(h)).toHaveLength(1)
		expect(players(h)).toHaveLength(2)
		expect(outbox(h)).toEqual([])
	})

	test("the backoff doubles and stops at 1 h", () => {
		expect([0, 1, 2].map(outboxBackoff)).toEqual([10 * SECOND, 20 * SECOND, 40 * SECOND])
		expect(outboxBackoff(9)).toBe(OUTBOX_BACKOFF_MAX_MS)
		expect(outboxBackoff(500)).toBe(OUTBOX_BACKOFF_MAX_MS)
	})

	test("an outbox deadline with no row is dropped", async () => {
		const { h, room } = await ended()
		h.sqlite
			.query("INSERT INTO deadlines (kind, seat, at) VALUES ('outbox', '', ?)")
			.run(h.clock.now)
		await room.alarm()
		expect(deadline(h, "outbox")).toEqual([])
		expect(matches(h)).toHaveLength(1)
	})
})

describe("the rematch window and the release", () => {
	test("the room stays ended and holds both users until the window closes", async () => {
		const { h, room } = await ended()
		await h.clock.advance((REMATCH_SECONDS - 1) * SECOND)
		await room.alarm()
		expect(status(h)).toBe("ended")
		expect(released(h)).toEqual([])
	})

	test("15 s after the end the room closes, releases both users, and sets the cleanup deadline", async () => {
		const { h, room } = await ended()
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		expect(status(h)).toBe("closed")
		expect(h.users.calls).toEqual([
			{ method: "release", userId: alice, args: [roomId] },
			{ method: "release", userId: budi, args: [roomId] },
		])
		expect(deadline(h, "rematch")).toEqual([])
		expect(deadline(h, "release")).toEqual([])
		expect(deadline(h, "cleanup")).toEqual([h.clock.now + CLEANUP_SECONDS * SECOND])
		expect(h.alarm.at()).toEqual(Option.some(h.clock.now + CLEANUP_SECONDS * SECOND))
	})

	test("a release that dies still tries the other seat, and the alarm calls both again", async () => {
		const { h, room } = await ended({ dieReleases: 1 })
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		expect(released(h)).toEqual([alice, budi])
		expect(deadline(h, "release")).toEqual([h.clock.now + RELEASE_RETRY_MS])
		await h.clock.advance(RELEASE_RETRY_MS)
		await room.alarm()
		expect(released(h)).toEqual([alice, budi, alice, budi])
		expect(deadline(h, "release")).toEqual([])
	})

	test("the release row is one retry step ahead of the close, so the inline calls come first", async () => {
		const { h, room } = await ended()
		const closeAt = h.clock.now + REMATCH_SECONDS * SECOND
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		const setsBefore = h.alarm.sets.length
		await room.alarm()
		const sets = h.alarm.sets.slice(setsBefore)
		expect(sets).toContainEqual(Option.some(closeAt + RELEASE_RETRY_MS))
		expect(sets).not.toContainEqual(Option.some(closeAt))
	})

	test("a release that fails once is tried again by the alarm until both players are released", async () => {
		const { h, room } = await ended({ failReleases: 1 })
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		// A's call failed, B's went through, and the mark says the release is not done.
		expect(status(h)).toBe("closed")
		expect(released(h)).toEqual([alice, budi])
		expect(deadline(h, "release")).toEqual([h.clock.now + RELEASE_RETRY_MS])

		await h.clock.advance(RELEASE_RETRY_MS)
		await room.alarm()
		expect(released(h)).toEqual([alice, budi, alice, budi])
		expect(deadline(h, "release")).toEqual([])
		expect(h.alarm.at()).toEqual(
			Option.some(h.clock.now + (CLEANUP_SECONDS * SECOND - RELEASE_RETRY_MS)),
		)
	})

	test("the release is not lost when the Room wakes from hibernation before the retry", async () => {
		const { h, room } = await ended({ failReleases: 2 })
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		expect(deadline(h, "release")).toHaveLength(1)
		const woken = await h.build()
		await h.clock.advance(RELEASE_RETRY_MS)
		await woken.alarm()
		expect(released(h)).toEqual([alice, budi, alice, budi])
		expect(deadline(h, "release")).toEqual([])
	})

	test("a rematch or release deadline in a room that is not in that state is dropped", async () => {
		const h = roomHarness()
		const room = await h.build()
		await room.init()
		for (const kind of ["rematch", "release", "cleanup", "outbox"]) {
			h.sqlite
				.query("INSERT INTO deadlines (kind, seat, at) VALUES (?, '', ?)")
				.run(kind, h.clock.now)
		}
		await room.alarm()
		expect(status(h)).toBe("waiting")
		expect(deadline(h, "rematch")).toEqual([])
		expect(deadline(h, "release")).toEqual([])
		expect(deadline(h, "cleanup")).toEqual([])
		expect(deadline(h, "outbox")).toEqual([])
		expect(h.users.calls).toEqual([])
	})

	test("a late or repeated alarm after the close changes nothing", async () => {
		const { h, room } = await ended()
		await h.clock.advance(REMATCH_SECONDS * SECOND)
		await room.alarm()
		const before = {
			calls: h.users.calls.length,
			matches: matches(h),
			deadlines: h.sqlite.query("SELECT * FROM deadlines").all(),
			alarm: h.alarm.at(),
		}
		await room.alarm()
		await h.clock.advance(60 * SECOND)
		await room.alarm()
		expect({
			calls: h.users.calls.length,
			matches: matches(h),
			deadlines: h.sqlite.query("SELECT * FROM deadlines").all(),
			alarm: h.alarm.at(),
		}).toEqual(before)
		expect(status(h)).toBe("closed")
	})
})

describe("the cleanup deadline", () => {
	const closed = async (options: Parameters<typeof roomHarness>[0] = {}) => {
		const made = await ended(options)
		await made.h.clock.advance(REMATCH_SECONDS * SECOND)
		await made.room.alarm()
		return made
	}

	test("3 days after the close the storage is emptied and the alarm removed", async () => {
		const { h, room } = await closed()
		await h.clock.advance(CLEANUP_SECONDS * SECOND - SECOND)
		await room.alarm()
		expect(metaRows(h)).toHaveLength(1)
		await h.clock.advance(SECOND)
		await room.alarm()
		expect(metaRows(h)).toEqual([])
		expect(h.alarm.at()).toEqual(Option.none())
	})

	test("the instance that ran the cleanup finds an empty room: a late alarm changes nothing, a connect closes with 4003", async () => {
		const { h, room } = await closed()
		await h.clock.advance(CLEANUP_SECONDS * SECOND)
		await room.alarm()
		await room.alarm()
		expect(h.sqlite.query("SELECT * FROM deadlines").all()).toEqual([])
		expect(metaRows(h)).toEqual([])
		expect(h.alarm.at()).toEqual(Option.none())
		const stranger = await room.connect(alice)
		expect(stranger.ws.closed?.code).toBe(CLOSE.noSeat)
		// A wake from hibernation sees the same empty room.
		const woken = await h.build()
		await woken.alarm()
		expect(metaRows(h)).toEqual([])
	})

	test("a match D1 does not have yet keeps the storage: the cleanup moves 1 h later", async () => {
		const { h, room } = await closed({ failD1: 1000 })
		await h.clock.advance(CLEANUP_SECONDS * SECOND)
		await room.alarm()
		expect(outbox(h)).toHaveLength(1)
		expect(deadline(h, "cleanup")).toEqual([h.clock.now + CLEANUP_RETRY_MS])

		// D1 comes back and the next try lands, before the cleanup is due again.
		h.d1.failNext(0)
		h.sqlite.query("UPDATE deadlines SET at = ? WHERE kind = 'outbox'").run(h.clock.now)
		await room.alarm()
		expect(matches(h)).toHaveLength(1)
		expect(outbox(h)).toEqual([])

		await h.clock.advance(CLEANUP_RETRY_MS)
		await room.alarm()
		expect(metaRows(h)).toEqual([])
	})

	test("a player who is not released yet keeps the storage too", async () => {
		const { h, room } = await closed({ failReleases: 1000 })
		await h.clock.advance(CLEANUP_SECONDS * SECOND)
		await room.alarm()
		expect(metaRows(h)).toHaveLength(1)
		expect(deadline(h, "cleanup")).toEqual([h.clock.now + CLEANUP_RETRY_MS])
	})
})
