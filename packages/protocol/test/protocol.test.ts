import { describe, expect, test } from "bun:test"
import { board, initialState, presetRules } from "@damdaman/engine"
import type {
	GameState as EngineGameState,
	IllegalDam as EngineIllegalDam,
	IllegalTurn as EngineIllegalTurn,
	Mode as EngineMode,
	PointId as EnginePointId,
	PresetName as EnginePresetName,
	RulesConfig as EngineRulesConfig,
	Seat as EngineSeat,
	Turn as EngineTurn,
} from "@damdaman/engine"
import { Schema } from "effect"
import type {
	IllegalDam,
	IllegalTurn,
	Mode,
	PresetName,
	RulesConfig,
	Seat,
	Turn,
} from "../src/index"
import {
	ClientMsg,
	GameState,
	InviteId,
	OpenInvite,
	PointId,
	RoomId,
	ServerMsg,
	SessionToken,
	UserId,
} from "../src/index"

// Acceptance 4, compile time: a decoded value is assignable to the engine's type, and the engine's value to the decoded type.
// If a schema drifts from the engine, `bun run typecheck` fails here.
type Fits<Decoded, Engine> = [Decoded] extends [Engine]
	? [Engine] extends [Decoded]
		? true
		: never
	: never
const _fits: [
	Fits<typeof GameState.Type, EngineGameState>,
	Fits<typeof RulesConfig.Type, EngineRulesConfig>,
	Fits<typeof Turn.Type, EngineTurn>,
	Fits<typeof PointId.Type, EnginePointId>,
	Fits<typeof Seat.Type, EngineSeat>,
	Fits<typeof Mode.Type, EngineMode>,
	Fits<typeof PresetName.Type, EnginePresetName>,
] = [true, true, true, true, true, true, true]
// The error classes carry the engine's `reason`, so a decoded error is an engine error.
const _turn = (e: IllegalTurn): EngineIllegalTurn => e
const _dam = (e: IllegalDam): EngineIllegalDam => e

const id = (prefix: string) => `${prefix}abcdefghijklmnopqrstuvwxyz`.slice(0, prefix.length + 26)
const user = id("us_")
const other = id("us_").replace(/a/, "b")
const room = id("rm_")
const invite = id("iv_")
const card = { userId: user, name: "Sari", avatarUrl: null, connected: true }
const setup = { rules: presetRules("klasik", 16), preset: "klasik" }
const state = initialState(presetRules("klasik", 16), "A")
const path = ["2,3", "2,4"]

// A value after a trip over the socket. The JSON round trip is the point, so structuredClone would test less.
// oxlint-disable-next-line unicorn/prefer-structured-clone
const overTheWire = <T>(value: T): unknown => JSON.parse(JSON.stringify(value))

/** A message as it arrives on the socket: JSON text, before any schema has seen it. */
const wire = (json: string): unknown => JSON.parse(json)

// The game state as the Room sends it: Maps become entries arrays.
const wireState = overTheWire(Schema.encodeSync(GameState)(state))
const view = {
	seq: 0,
	roomId: room,
	setup,
	seats: { A: card, B: { ...card, userId: other, avatarUrl: "https://example.com/a.png" } },
	you: "A",
	game: wireState,
	turnDeadline: 1_700_000_030_000,
	serverNow: 1_700_000_000_000,
	banks: { A: 30_000, B: 300_000 },
	afkDeadline: 1_700_000_015_000,
	drawOffer: null,
	status: "playing",
	stats: { kings: { A: 1, B: 0 }, dams: { A: 0, B: 2 } },
	startedAt: 1_699_999_990_000,
}
const inviteFields = { inviteId: invite, from: card, setup, expiresAt: 1_700_000_060_000 }
const summary = {
	roomId: room,
	setup,
	seats: { A: user, B: other },
	firstSeat: "A",
	result: { kind: "win", winner: "A", reason: "resign" },
	turns: 12,
	startedAt: 1_700_000_000_000,
	endedAt: 1_700_000_300_000,
}

// Every message in the two protocol tables of docs/architecture/system-reference.md.
const clientWire: Record<string, Record<string, unknown>> = {
	"queue:join": { mode: 16, preset: "klasik" },
	"queue:leave": {},
	"invite:send": { setup },
	"invite:cancel": { inviteId: invite },
	"invite:accept": { inviteId: invite },
	"invite:decline": { inviteId: invite },
	"room:sync": {},
	"game:turn": { seq: 3, path },
	"game:claim_dam": { seq: 3, points: ["1,2", "3,2", "0,2"] },
	"game:resign": { seq: 3 },
	"game:offer_draw": { seq: 3 },
	"game:answer_draw": { seq: 3, accept: true },
	"game:present": {},
	"room:rematch": {},
	"room:leave": {},
}
const serverWire: Record<string, Record<string, unknown>> = {
	"lobby:status": {
		status: "invited",
		invitesIn: [inviteFields],
		inviteOut: { inviteId: invite, to: card, setup, expiresAt: 1_700_000_060_000 },
	},
	"match:found": { roomId: room, opponent: card },
	"invite:received": inviteFields,
	"invite:closed": { inviteId: invite, reason: "accepted_elsewhere" },
	"friends:changed": {},
	error: { tag: "BadOrigin", message: "Bad origin" },
	"room:snapshot": { view },
	"game:turn_played": {
		seq: 4,
		seat: "A",
		path,
		captured: ["2,3"],
		promoted: false,
		pendingDam: { against: "A", count: 3 },
		turnDeadline: 1_700_000_030_000,
		bank: 295_000,
	},
	"game:dam_claimed": { seq: 5, seat: "B", points: ["1,2"] },
	"game:draw_offered": { seq: 5, by: "A" },
	"game:presence": { seq: 6, seat: "B", connected: false, reconnectDeadline: 1_700_000_060_000 },
	"game:afk": { seq: 6, seat: "A", deadline: 1_700_000_015_000 },
	"room:ended": { seq: 7, summary },
	"room:rematch_state": { seq: 8, ready: ["A"], deadline: 1_700_000_015_000 },
	"room:moved": { newRoomId: id("rm_").replace(/a/, "c") },
	"game:rejected": { seq: 9, error: wire('{"_tag":"IllegalTurn","reason":"bad_path"}') },
}

const withTag = (
	wire: Record<string, Record<string, unknown>>,
): Array<readonly [string, Record<string, unknown>]> =>
	Object.entries(wire).map(([tag, fields]) => [tag, { _tag: tag, ...fields }] as const)

const suites = [
	{
		name: "ClientMsg",
		count: 15,
		schema: ClientMsg,
		tags: Object.keys(clientWire),
		messages: withTag(clientWire),
	},
	{
		name: "ServerMsg",
		count: 16,
		schema: ServerMsg,
		tags: Object.keys(serverWire),
		messages: withTag(serverWire),
	},
] as const

describe.each(suites)("$name", ({ schema, tags, messages, count }) => {
	test("has exactly the messages of the protocol table", () => {
		expect(tags).toHaveLength(count)
		expect(Object.keys(schema.cases).sort()).toEqual([...tags].sort())
	})

	test.each(messages)("%s: encode then decode gives the same value", (_tag, wire) => {
		const value = Schema.decodeUnknownSync(schema)(wire)
		const encoded = Schema.encodeSync(schema)(value)
		// The encoded form is plain JSON, and it is what the client sent.
		expect(overTheWire(encoded)).toEqual(wire)
		expect(Schema.decodeUnknownSync(schema)(overTheWire(encoded))).toEqual(value)
	})

	test.each(messages)("%s: a missing field fails", (_tag, wire) => {
		for (const field of Object.keys(wire).filter((k) => k !== "_tag")) {
			const { [field]: _, ...rest } = wire
			expect(() => Schema.decodeUnknownSync(schema)(rest)).toThrow()
		}
	})

	test("an unknown tag fails", () => {
		expect(() => Schema.decodeUnknownSync(schema)(wire('{"_tag":"game:cheat"}'))).toThrow()
		expect(() => Schema.decodeUnknownSync(schema)({})).toThrow()
	})
})

describe("rejection errors", () => {
	test.each([
		'{"_tag":"IllegalTurn","reason":"must_capture"}',
		'{"_tag":"IllegalDam","reason":"wrong_count"}',
		'{"_tag":"StaleSeq","expected":3,"got":2}',
		'{"_tag":"NotPlaying","status":"ended"}',
	])("game:rejected carries %s", (error) => {
		const rejected = wire(`{"_tag":"game:rejected","seq":1,"error":${error}}`)
		const msg = Schema.decodeUnknownSync(ServerMsg)(rejected)
		expect<unknown>(Schema.encodeSync(ServerMsg)(msg)).toEqual(rejected)
	})

	test("an error outside the four fails", () => {
		for (const error of ['{"_tag":"RematchClosed"}', '{"_tag":"IllegalTurn","reason":"nope"}']) {
			const rejected = wire(`{"_tag":"game:rejected","seq":1,"error":${error}}`)
			expect(() => Schema.decodeUnknownSync(ServerMsg)(rejected)).toThrow()
		}
	})
})

describe("invite link", () => {
	const setupJson = JSON.stringify(setup)

	test("invite:send takes a setup and drops any invitee", () => {
		const decode = Schema.decodeUnknownSync(ClientMsg)
		expect(() => decode(wire(`{"_tag":"invite:send","setup":${setupJson}}`))).not.toThrow()
		const withTo = decode(wire(`{"_tag":"invite:send","setup":${setupJson},"to":"${other}"}`))
		expect(withTo).not.toHaveProperty("to")
		expect(() => decode(wire(`{"_tag":"invite:send","to":"${other}"}`))).toThrow()
	})

	test("lobby:status carries inviteOut.to as null until the link is opened", () => {
		const status = (to: string) =>
			wire(
				`{"_tag":"lobby:status","status":"inviting","invitesIn":[],"inviteOut":{"inviteId":"${invite}","to":${to},"setup":${setupJson},"expiresAt":1700000600000}}`,
			)
		const decode = Schema.decodeUnknownSync(ServerMsg)
		expect(() => decode(status("null"))).not.toThrow()
		expect(() => decode(status(`"${other}"`))).toThrow()
	})

	test("OpenInvite is the inviter's id and the invite id", () => {
		const decode = Schema.decodeUnknownSync(OpenInvite)
		const body = (from: string, inviteId: string) =>
			wire(`{"from":"${from}","inviteId":"${inviteId}"}`)
		expect<unknown>(decode(body(user, invite))).toEqual({ from: user, inviteId: invite })
		expect(() => decode(body(user, room))).toThrow()
		expect(() => decode(body(invite, invite))).toThrow()
		expect(() => decode(wire(`{"from":"${user}"}`))).toThrow()
	})
})

describe("ids and points", () => {
	test("each id takes its own prefix only", () => {
		expect(() => Schema.decodeUnknownSync(UserId)(user)).not.toThrow()
		expect(() => Schema.decodeUnknownSync(RoomId)(room)).not.toThrow()
		expect(() => Schema.decodeUnknownSync(InviteId)(invite)).not.toThrow()
		expect(() => Schema.decodeUnknownSync(UserId)(room)).toThrow()
		expect(() => Schema.decodeUnknownSync(RoomId)(user)).toThrow()
		expect(() => Schema.decodeUnknownSync(UserId)("us_short")).toThrow()
	})

	test("a session token is 32 bytes of base64url", () => {
		expect(() => Schema.decodeUnknownSync(SessionToken)("A".repeat(43))).not.toThrow()
		expect(() => Schema.decodeUnknownSync(SessionToken)("A".repeat(44))).toThrow()
		expect(() => Schema.decodeUnknownSync(SessionToken)("A+".repeat(21) + "A")).toThrow()
	})

	test("a point is x 0 to 4 and y 0 to 8", () => {
		for (const ok of ["0,0", "4,8", "2,4"]) {
			expect(() => Schema.decodeUnknownSync(PointId)(ok)).not.toThrow()
		}
		for (const bad of ["5,0", "0,9", "-1,0", "1;2", "1,2,3", ""]) {
			expect(() => Schema.decodeUnknownSync(PointId)(bad)).toThrow()
		}
	})

	test("a turn path and a DAM claim hold at most 37 points", () => {
		const decode = Schema.decodeUnknownSync(ClientMsg)
		const points = (n: number) => JSON.stringify(Array(n).fill("2,4"))
		const turn = (n: number) => wire(`{"_tag":"game:turn","seq":0,"path":${points(n)}}`)
		const claim = (n: number) => wire(`{"_tag":"game:claim_dam","seq":0,"points":${points(n)}}`)
		for (const message of [turn, claim]) {
			expect(() => decode(message(37))).not.toThrow()
			expect(() => decode(message(38))).toThrow()
		}
		expect(board(16).points).toHaveLength(37)
	})

	test("a game state decoded from JSON runs in the engine's types", () => {
		const decoded: EngineGameState = Schema.decodeUnknownSync(GameState)(wireState)
		expect(decoded.board.size).toBe(state.board.size)
		expect(decoded).toEqual(state)
	})
})
