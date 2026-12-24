import { describe, expect, test } from "bun:test"
import type { PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { AtomRegistry } from "effect/reactivity"
import { defaultSetup, localSource } from "../src/match/local-source"
import { joinSecondsLeft, nextJoined, nextRequeue, START_MS, startPhase } from "../src/match/start"
import type { Found, Origin, Requeue } from "../src/match/start"
import { connectMatch, serverAtom } from "../src/match/store"
import type { MatchView } from "../src/match/types"

const roomId = `rm_${"r".repeat(26)}` as RoomId
const otherRoom = `rm_${"o".repeat(26)}` as RoomId
const registry = AtomRegistry.make()
connectMatch(registry, localSource(defaultSetup, "A"))
const local = registry.get(serverAtom)
if (local === null) {
	throw new Error("The local match should start with a view")
}
const viewOf = (status: MatchView["status"], ply = 0): MatchView => ({
	...local,
	roomId,
	status,
	game: { ...local.game, ply },
})
const opponent: PlayerCard = {
	userId: `us_${"b".repeat(26)}` as UserId,
	name: "Dimas",
	avatarUrl: null,
	connected: false,
}
const found: Found = { roomId, opponent, origin: null, at: 0 }
const base = {
	roomId,
	view: null,
	joined: null,
	found,
	connection: { kind: "live" },
	late: false,
} as const

describe("how a match starts", () => {
	test("before the Room answers, this player is the one still connecting", () => {
		expect(startPhase({ ...base, connection: { kind: "reconnecting" } })).toBe("waiting-you")
	})

	test("in the room, the wait is for the opponent, and for this player once the socket drops", () => {
		const view = viewOf("waiting")
		expect(startPhase({ ...base, view })).toBe("waiting-them")
		expect(startPhase({ ...base, view, connection: { kind: "reconnecting" } })).toBe("waiting-you")
	})

	test("a match that plays, or that ended after a move, is not in its start", () => {
		expect(startPhase({ ...base, view: viewOf("playing") })).toBeNull()
		expect(startPhase({ ...base, view: viewOf("ended", 4) })).toBeNull()
	})

	test("a match that ended before a move but did play shows its result", () => {
		expect(
			startPhase({ ...base, view: viewOf("ended"), joined: { roomId, seen: "playing" } }),
		).toBeNull()
	})

	test("a no-show queues again, offers the friend again, or lets the player choose when the start is unknown", () => {
		const cancelled = {
			...base,
			view: viewOf("closed"),
			joined: { roomId, seen: "waiting" },
		} as const
		const from = (origin: Origin | null) =>
			startPhase({ ...cancelled, found: { ...found, origin } })
		expect(from({ kind: "queue", mode: 16, preset: "klasik" })).toBe("requeue")
		expect(from({ kind: "invite" })).toBe("no-show-friend")
		expect(from(null)).toBe("no-show")
		expect(startPhase({ ...cancelled, found: null })).toBe("no-show")
	})

	test("a player who never got in could not connect: too late, a closed match, or a lost seat", () => {
		expect(startPhase({ ...base, connection: { kind: "reconnecting" }, late: true })).toBe(
			"cannot-connect",
		)
		expect(startPhase({ ...base, view: viewOf("closed") })).toBe("cannot-connect")
		expect(startPhase({ ...base, connection: { kind: "closed", why: "lost" } })).toBe(
			"cannot-connect",
		)
	})

	test("an old match opened from its address is not a failed start", () => {
		expect(startPhase({ ...base, found: null, view: viewOf("closed") })).toBeNull()
		expect(startPhase({ ...base, found: { ...found, roomId: otherRoom } })).toBeNull()
	})

	test("what this browser saw is kept once the match ends, and starts over in a new room", () => {
		const waiting = nextJoined(null, viewOf("waiting"))
		expect(waiting).toEqual({ roomId, seen: "waiting" })
		expect(nextJoined(waiting, viewOf("closed"))).toBe(waiting)
		expect(nextJoined(waiting, viewOf("playing"))).toEqual({ roomId, seen: "playing" })
		expect(nextJoined(waiting, { ...viewOf("waiting"), roomId: otherRoom })).toEqual({
			roomId: otherRoom,
			seen: "waiting",
		})
	})

	test("the countdown shows after 5 seconds and stops at 0", () => {
		expect(joinSecondsLeft(0, 4999)).toBeNull()
		expect(joinSecondsLeft(0, 5000)).toBe(15)
		expect(joinSecondsLeft(0, START_MS + 3000)).toBe(0)
	})
})

describe("back to the queue after a no-show", () => {
	const pending: Requeue = { mode: 16, preset: "klasik", missed: "Dimas", step: "pending" }
	const sent: Requeue = { ...pending, step: "sent" }
	const queued: Requeue = { ...pending, step: "queued" }

	test("the join waits for the Room to free the player and for a live socket", () => {
		expect(nextRequeue(pending, "in_match", true)).toBe(pending)
		expect(nextRequeue(pending, "idle", false)).toBe(pending)
		expect(nextRequeue(pending, "idle", true)).toEqual(sent)
	})

	test("a player who invites a friend instead is not queued after that", () => {
		expect(nextRequeue(pending, "inviting", true)).toBeNull()
	})

	test("one join is sent, and again only when the socket dropped", () => {
		expect(nextRequeue(sent, "idle", true)).toBe(sent)
		expect(nextRequeue(sent, "idle", false)).toEqual(pending)
	})

	test("the notice stays while queued and goes with the queue", () => {
		expect(nextRequeue(sent, "queued", true)).toEqual(queued)
		expect(nextRequeue(queued, "queued", true)).toBe(queued)
		expect(nextRequeue(queued, "in_match", true)).toBeNull()
		expect(nextRequeue(queued, "idle", true)).toBeNull()
		expect(nextRequeue(sent, "in_match", true)).toBeNull()
	})
})
