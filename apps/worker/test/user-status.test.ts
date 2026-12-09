import { describe, expect, test } from "bun:test"
import { Result } from "effect"
import {
	ARROWS,
	clientStatus,
	presenceOf,
	StatusConflict,
	transition,
} from "../src/domain/user-status.ts"
import type { InternalStatus, StatusEvent } from "../src/domain/user-status.ts"

const statuses: ReadonlyArray<InternalStatus> = [
	"idle",
	"queued",
	"invited",
	"accepting",
	"inviting",
	"in_match",
]

/** The arrows of the "User status" diagram in the system design, one entry each, written out by hand. */
const arrows: ReadonlyArray<readonly [InternalStatus, StatusEvent, InternalStatus]> = [
	["idle", "joinQueue", "queued"],
	["queued", "leaveQueue", "idle"],
	["queued", "claim", "in_match"],
	["in_match", "unclaim", "queued"],
	["idle", "createInvite", "inviting"],
	["inviting", "inviteClosed", "idle"],
	["inviting", "inviteAccepted", "in_match"],
	["idle", "receiveInvite", "invited"],
	["invited", "declineInvites", "idle"],
	["invited", "joinQueue", "queued"],
	["invited", "acceptInvite", "accepting"],
	["accepting", "inviterConfirms", "in_match"],
	["accepting", "inviteGone", "idle"],
	["accepting", "inviteGoneKeep", "invited"],
	["in_match", "release", "idle"],
	// The doc says an `invited` user "can hold several invites", so a second one is not a conflict.
	["invited", "receiveInvite", "invited"],
]

/** Each event and the status it leads to. */
const outcomes = new Map<StatusEvent, InternalStatus>(arrows.map(([, event, to]) => [event, to]))

describe("user status transitions", () => {
	for (const [from, event, to] of arrows) {
		test(`${from} --${event}--> ${to}`, () => {
			expect(transition(from, event)).toEqual(Result.succeed(to))
		})
	}

	test("the table in the code has the events of the diagram, and no other", () => {
		expect(Object.keys(ARROWS).sort()).toEqual([...outcomes.keys()].sort())
	})

	for (const [event, wanted] of outcomes) {
		for (const from of statuses) {
			if (arrows.some(([f, e]) => f === from && e === event)) {
				continue
			}
			test(`${event} in ${from} is refused with StatusConflict`, () => {
				expect(transition(from, event)).toEqual(
					Result.fail(new StatusConflict({ current: from, wanted })),
				)
			})
		}
	}
})

describe("the status a client sees", () => {
	test("accepting shows as invited, and the rest as themselves", () => {
		expect(clientStatus("accepting")).toBe("invited")
		for (const status of statuses.filter((s) => s !== "accepting")) {
			expect(clientStatus(status)).toBe(status)
		}
	})
})

describe("presence", () => {
	const online: ReadonlyArray<readonly [InternalStatus, "online" | "in_match", boolean]> = [
		["idle", "online", true],
		["queued", "online", false],
		["invited", "online", true],
		["inviting", "online", false],
		["accepting", "online", false],
		["in_match", "in_match", false],
	]
	for (const [status, presence, invitable] of online) {
		test(`${status} with a socket is ${presence}, invitable ${invitable}`, () => {
			expect(presenceOf(status, true)).toEqual({ presence, invitable })
		})
	}
	for (const status of statuses) {
		test(`${status} with no socket is offline and not invitable`, () => {
			expect(presenceOf(status, false)).toEqual({ presence: "offline", invitable: false })
		})
	}
})
