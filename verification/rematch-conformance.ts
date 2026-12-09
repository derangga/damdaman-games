// Runs the Room and the web client on seeded event traces, next to the compiled Bend model of the rematch window
// (verification/rematch.bend), and fails on any difference. `bun run verify` builds the model first
// (verification/build/rematch.mjs), then runs this from the repo root.
//
// Each trace is a fresh Room over the worker tests' fakes (storage, sockets, alarm, clock) with two seats connected,
// and seat A's real client: room-socket's handlers, the match store's `rematchAtom` and `rematchStatus`. The random
// events are the model's: the match ends (seat B resigns), the next message reaches the client, a seat presses, seat
// A's socket drops and comes back with a snapshot, the deadline passes, a stuck move is retried. After each event:
//  1. the messages the Room sent seat A are the ones the model says it sends,
//  2. the model and the client agree on what the client holds (deadline, ready seats, waiting for a snapshot) and on
//     what the result screen shows (the `rematchStatus` kind),
//  3. the law the proof states about the model, asserted on the code: when the room is `ended`, not both seats are
//     ready, and seat A's client has received everything the Room sent it, the client holds the deadline and the
//     zone shows `open` or `waiting`.
// A Room that never sends the state after `room:ended` (issue 88) fails here with no model involved, at check 3.
import { ClientMsg, ServerMsg } from "../packages/protocol/src/index"
import { AtomRegistry } from "effect/reactivity"
import { pause } from "../apps/worker/test/queue-fakes"
import {
	alice,
	budi,
	messages,
	roomHarness,
	roomId,
	seats,
	setup,
} from "../apps/worker/test/room-fakes"
import { rematchStatus } from "../apps/web/src/match/rematch"
import { connectionAtom, connectMatch, rematchAtom, serverAtom } from "../apps/web/src/match/store"
import { roomSource } from "../apps/web/src/net/room-socket"
import type { RoomSocketDeps } from "../apps/web/src/net/room-socket"
import model from "./build/rematch.mjs"

// ---- Bend values ----

type Bend = Record<string, any>
type BendList = { $: "Nil" } | { $: "Con"; head: unknown; tail: BendList }

const m = model as Record<string, (...args: Array<any>) => any>
const call = (name: string, ...args: Array<unknown>) => {
	const fn = m[name]
	if (!fn) {
		throw new Error(`the model has no def ${name}`)
	}
	return fn(...args)
}
const array = <T>(l: BendList): Array<T> => {
	const out: Array<T> = []
	for (let at = l; at.$ === "Con"; at = at.tail) {
		out.push(at.head as T)
	}
	return out
}

type Ev =
	| { $: "EEnds" }
	| { $: "ERecv" }
	| { $: "EPress"; a: boolean; stuck: boolean }
	| { $: "EDrop" }
	| { $: "EReconnect" }
	| { $: "EDeadline" }
	| { $: "EMoved" }

// ---- what the Room sends, in the model's words ----

/** `over`: the deadline in the message is not in the future when the Room sends it. */
const modelMsg = (msg: ServerMsg, now: number): Bend => {
	if (ServerMsg.guards["room:snapshot"](msg)) {
		const status = { playing: "Playing", ended: "Finished", closed: "Closed", waiting: "Playing" }
		return { $: "MSnap", status: { $: status[msg.view.status] } }
	}
	if (ServerMsg.guards["room:ended"](msg)) {
		return { $: "MEnded" }
	}
	if (ServerMsg.guards["room:rematch_state"](msg)) {
		return {
			$: "MState",
			a: msg.ready.includes("A"),
			b: msg.ready.includes("B"),
			over: msg.deadline <= now,
		}
	}
	if (ServerMsg.guards["room:moved"](msg)) {
		return { $: "MMoved" }
	}
	if (ServerMsg.guards.error(msg) && msg.tag === "RematchClosed") {
		return { $: "MRefused" }
	}
	throw new Error(`the Room sent seat A a message the model has no word for: ${msg._tag}`)
}

/** The `seq` a message tells seat B, whose snapshot and presences name the room's. */
const seqOf = (msg: ServerMsg) => {
	if (ServerMsg.guards["room:snapshot"](msg)) {
		return [msg.view.seq]
	}
	return ServerMsg.guards["game:presence"](msg) ? [msg.seq] : []
}

/** A Bend message as plain JSON, for comparing. */
const plain = (msg: Bend): string => JSON.stringify(msg)

// ---- the random traces ----

const rngFrom = (seed: number) => {
	let s = seed >>> 0
	return () => {
		s = (s + 0x6d_2b_79_f5) >>> 0
		let t = s
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
	}
}

const TRACES = 1500
const EVENTS = 14

const failures: Array<string> = []
const fail = (where: string, what: string) => {
	if (failures.length < 20) {
		failures.push(`${where}\n    ${what}`)
	}
}

const stats = {
	traces: 0,
	events: 0,
	messages: 0,
	laws: 0,
	ends: 0,
	presses: 0,
	stuck: 0,
	drops: 0,
	reconnects: 0,
	deadlines: 0,
	moves: 0,
	refused: 0,
}
const kinds = new Map<string, number>()

const trace = async (seed: number) => {
	const where = `trace ${seed}`
	const rng = rngFrom(seed)
	// Moving to the new room fails the first time, and the Room retries from its alarm or at the next press.
	let failing = rng() < 0.5
	const h = roomHarness({ failReleases: failing ? 3 : 0 })
	const room = await h.build()
	await room.init(setup, seats, "A")
	let current = await room.connect(alice)
	const other = await room.connect(budi)

	// seat A's client: room-socket and the match store over a fake WebSocket
	class ClientWs {
		static all: Array<ClientWs> = []
		readyState = 1
		sent: Array<string> = []
		onmessage: ((event: { data: string }) => void) | null = null
		onclose: ((event: { code: number }) => void) | null = null
		constructor(readonly url: string) {
			ClientWs.all.push(this)
		}
		send(data: string) {
			this.sent.push(data)
		}
		close() {
			this.readyState = 3
		}
	}
	const reconnect: { run: (() => void) | null } = { run: null }
	const deps: RoomSocketDeps = {
		origin: "http://localhost",
		WebSocket: ClientWs as unknown as typeof WebSocket,
		setTimeout: (run) => {
			reconnect.run = run
			return 1
		},
		clearTimeout: () => {
			reconnect.run = null
		},
		now: () => h.clock.now,
		document: Object.assign(new EventTarget(), { visibilityState: "visible" as const }),
	}
	const registry = AtomRegistry.make()
	const source = roomSource(roomId, deps)
	connectMatch(registry, source)
	let ws = ClientWs.all[0]!

	// what the Room sent seat A's current socket and the client has not yet read
	let read = 0
	const unread = () => current.ws.sent.length - read
	const feed = () => {
		ws.onmessage?.({ data: current.ws.sent[read]! })
		read += 1
	}
	while (unread() > 0) {
		feed()
	}

	const statusOf = () =>
		(h.sqlite.query("SELECT status FROM meta").get() as { status: string }).status
	const readyOf = () =>
		JSON.parse(
			(h.sqlite.query("SELECT rematch_ready FROM state").get() as { rematch_ready: string })
				.rematch_ready,
		) as Array<string>
	const rowAt = () =>
		(
			h.sqlite.query("SELECT at FROM deadlines WHERE kind = 'rematch'").get() as {
				at: number
			} | null
		)?.at ?? null

	let world = call("start")
	let windowEnd = 0
	const press = ClientMsg.cases["room:rematch"].make({})

	// What the Room sent seat A's current socket, in the model's words, read when it was sent: `over` depends on the clock.
	let normed: Array<Bend> = []
	const observe = () => {
		const all = messages(current)
		for (let i = normed.length; i < all.length; i++) {
			normed.push(modelMsg(all[i]!, h.clock.now))
		}
	}
	observe()

	const expectSent = (label: string, from: number, expected: Array<Bend>) => {
		observe()
		const got = normed.slice(from).map(plain)
		const want = expected.map(plain)
		stats.messages += got.length
		if (got.join(" ") !== want.join(" ")) {
			fail(where, `${label}: the Room sent [${got.join(" ")}], the model says [${want.join(" ")}]`)
		}
	}

	const clientKind = () => {
		const view = registry.get(serverAtom)
		const rematch = registry.get(rematchAtom)
		return {
			kind: rematchStatus(rematch, "A", view!.status, h.clock.now).kind,
			rematch,
			live: registry.get(connectionAtom).kind === "live",
		}
	}
	const KIND = {
		pending: "KPending",
		open: "KOpen",
		waiting: "KWaiting",
		starting: "KStarting",
		closed: "KClosed",
	} as const

	const compare = (label: string) => {
		const { kind, rematch, live } = clientKind()
		const mc = world.client
		const wantKind = call("kindOf", mc, world.late).$
		if (KIND[kind] !== wantKind) {
			fail(where, `${label}: the zone shows ${kind}, the model says ${wantKind}`)
		}
		const here = `${rematch.deadline !== null} ${rematch.ready.includes("A")} ${rematch.ready.includes("B")} ${live}`
		const want = `${mc.dl} ${mc.a} ${mc.b} ${!mc.waiting}`
		if (here !== want) {
			fail(
				where,
				`${label}: the client holds [deadline ready.A ready.B live] ${here}, the model ${want}`,
			)
		}
		const status = (
			{ Playing: "playing", Finished: "ended", Closed: "closed" } as Record<string, string>
		)[world.room.status.$]
		if (statusOf() !== status) {
			fail(where, `${label}: the room is ${statusOf()}, the model says ${status}`)
		}
		const sentSync = ws.sent.some((text) => !text.includes("room:rematch"))
		if (sentSync) {
			fail(
				where,
				`${label}: the client sent something other than room:rematch, a resync the model has no step for`,
			)
		}
		// the law, on the code
		const ready = statusOf() === "ended" ? readyOf() : []
		const open = statusOf() === "ended" && ready.length < 2
		if (open && live && unread() === 0) {
			stats.laws += 1
			if (rematch.deadline === null || (kind !== "open" && kind !== "waiting")) {
				fail(
					where,
					`${label}: the window is open and the client has everything the Room sent, but it holds deadline ${rematch.deadline} and the zone shows ${kind}`,
				)
			}
		}
		kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
	}

	const withTime = async (call: Promise<unknown>) => {
		let done = false
		const settled = call.finally(() => {
			done = true
		})
		while (!done) {
			await h.clock.advance(100)
			await pause(0)
		}
		await settled
	}

	const modelUp = () => world.up
	// The client takes the Room's clock from a snapshot (`serverNow`), so a snapshot that is still on the way when the
	// clock moves would skew every deadline it reads. The traces do not move the clock in that case: no real network
	// holds a snapshot for seconds.
	const snapshotOnTheWay = () =>
		messages(current)
			.slice(read)
			.some((msg) => ServerMsg.guards["room:snapshot"](msg))
	const sentFor = (e: Ev) => array<Bend>(call("outSent", call("roomOut", world.room, e)))

	compare("start")
	for (let i = 0; i < EVENTS; i++) {
		const status = world.room.status.$
		const bothReady = world.room.a && world.room.b
		const row = rowAt()
		// Seat A's window is the interesting part, so the events lean on what the room can do in its status.
		const weights: Array<[Ev, number]> = [
			[{ $: "EEnds" }, status === "Playing" ? 5 : 1],
			[{ $: "ERecv" }, 4],
			[{ $: "EPress", a: true, stuck: failing }, status === "Playing" ? 0 : 3],
			[{ $: "EPress", a: false, stuck: failing }, status === "Playing" ? 1 : 3],
			[{ $: "EDrop" }, 2],
			[{ $: "EReconnect" }, 2],
			[{ $: "EDeadline" }, status === "Finished" ? 1.5 : 0.5],
			[{ $: "EMoved" }, bothReady ? 2 : 0.2],
		]
		let pick = rng() * weights.reduce((sum, [, weight]) => sum + weight, 0)
		const e = weights.find(([, weight]) => (pick -= weight) < 0)![0]
		const before = current.ws.sent.length
		const label = `event ${i} ${JSON.stringify(e)} (room ${status}, ${world.up ? "up" : "down"}, ${array(world.pending).length} on the way)`

		if (e.$ === "EEnds") {
			// the match ends: seat B resigns, at the `seq` the Room holds
			if (status !== "Playing") {
				continue
			}
			const seq = messages(other).flatMap(seqOf)
			await room.send(other, ClientMsg.cases["game:resign"].make({ seq: seq.at(-1)! }))
			windowEnd = rowAt() ?? 0
			stats.ends += 1
			expectSent(label, before, modelUp() ? sentFor(e) : [])
		} else if (e.$ === "ERecv") {
			if (!modelUp() || unread() === 0) {
				continue
			}
			const next = array<Bend>(world.pending)[0]
			const got = normed[read]!
			if (plain(got) !== plain(next!)) {
				fail(where, `${label}: the next message is ${plain(got)}, the model says ${plain(next!)}`)
			}
			feed()
		} else if (e.$ === "EPress") {
			if (e.stuck && snapshotOnTheWay()) {
				continue
			}
			if (e.a) {
				// seat A's screen offers the button only when the zone is open and the socket is live
				const { kind, live } = clientKind()
				if (kind !== "open" || !live || !modelUp()) {
					continue
				}
				source.rematch()
				const sending = room.sendFrame(current, ws.sent.at(-1)!)
				await (e.stuck ? withTime(sending) : sending)
			} else {
				const sending = room.send(other, press)
				await (e.stuck ? withTime(sending) : sending)
			}
			stats.presses += 1
			const sent = modelUp() ? sentFor(e) : []
			expectSent(label, before, sent)
			if (sent.some((msg) => msg.$ === "MRefused")) {
				stats.refused += 1
			}
		} else if (e.$ === "EDrop") {
			if (!modelUp()) {
				continue
			}
			await room.drop(current)
			ws.readyState = 3
			ws.onclose?.({ code: 1006 })
			stats.drops += 1
		} else if (e.$ === "EReconnect") {
			if (modelUp()) {
				continue
			}
			current = await room.connect(alice)
			read = 0
			normed = []
			reconnect.run?.()
			ws = ClientWs.all.at(-1)!
			stats.reconnects += 1
			expectSent(label, 0, array<Bend>(call("snapsOf", world.room)))
		} else if (e.$ === "EDeadline") {
			if (status !== "Finished" || row === null || snapshotOnTheWay()) {
				continue
			}
			// the alarm fires when the window closes, or later when a stuck move is retried
			await h.clock.advance(Math.max(row, windowEnd) - h.clock.now)
			await room.alarm()
			stats.deadlines += 1
			expectSent(label, before, modelUp() ? sentFor(e) : [])
		} else {
			// the retry of a stuck move, from the alarm before the window's deadline
			if (
				status !== "Finished" ||
				!bothReady ||
				row === null ||
				row >= windowEnd ||
				snapshotOnTheWay()
			) {
				continue
			}
			await h.clock.advance(row - h.clock.now)
			await room.alarm()
			stats.moves += 1
			expectSent(label, before, modelUp() ? sentFor(e) : [])
		}
		stats.events += 1
		world = call("step", world, e)
		if (e.$ === "EPress" && world.room.a && world.room.b && status === "Finished") {
			// the move was tried, and the failures are used up
			stats.stuck += failing ? 1 : 0
			failing = false
		}
		compare(label)
	}
	stats.traces += 1
}

// The Room logs the failed calls the fakes make on purpose.
const { log, warn, error } = console
console.log = console.warn = console.error = () => {}
const started = performance.now()
for (let seed = 1; seed <= TRACES; seed++) {
	await trace(seed * 7919)
}
Object.assign(console, { log, warn, error })

console.log(
	`rematch conformance: ${stats.traces} traces, ${stats.events} events, ${stats.messages} Room messages compared, in ${((performance.now() - started) / 1000).toFixed(1)} s`,
)
console.log(
	`coverage: ${stats.ends} ends, ${stats.presses} presses (${stats.stuck} on a stuck move), ${stats.drops} drops, ${stats.reconnects} reconnects, ` +
		`${stats.deadlines} deadlines, ${stats.moves} retried moves, ${stats.refused} refusals, ${stats.laws} checks of the law on the code`,
)
console.log(`zone shown: ${[...kinds].map(([k, n]) => `${k} ${n}`).join(", ")}`)

const needs: Array<[string, number]> = [
	["ends", stats.ends],
	["presses", stats.presses],
	["presses on a stuck move", stats.stuck],
	["drops", stats.drops],
	["reconnects", stats.reconnects],
	["deadlines", stats.deadlines],
	["retried moves", stats.moves],
	["refusals", stats.refused],
	["checks of the law on the code", stats.laws],
	...["pending", "open", "waiting", "starting", "closed"].map((k): [string, number] => [
		`${k} zones`,
		kinds.get(k) ?? 0,
	]),
]
for (const [what, n] of needs) {
	if (n === 0) {
		fail("coverage", `no ${what} were played`)
	}
}

if (failures.length > 0) {
	console.error(`FAILED: ${failures.length} difference(s)\n${failures.join("\n")}`)
	process.exit(1)
}
console.log(
	"rematch conformance: the Room, the client and the model agree, and the law holds on the code",
)
