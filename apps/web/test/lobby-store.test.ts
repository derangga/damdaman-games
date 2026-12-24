import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type { InviteId, InviteIn, InviteOut, PlayerCard, RoomId, UserId } from "@damdaman/protocol"
import { presetRules } from "@damdaman/engine"
import { AtomRegistry } from "effect/reactivity"
import { closeAudio, unlockAudio } from "../src/audio/engine"
import { mutedAtom, playInviteSound } from "../src/audio/sound"
import {
	connectLobby,
	disconnectLobby,
	lobbyActions,
	lobbyAtom,
	openLobby,
} from "../src/lobby/store"
import type { LobbyEvent, LobbySource } from "../src/net/lobby-socket"
import { fakeAudio } from "./fake-audio"

const server = ServerMsg.cases
const client = ClientMsg.cases

const userId = (letter: string) => `us_${letter.repeat(26)}` as UserId
const inviteId = (letter: string) => `iv_${letter.repeat(26)}` as InviteId
const roomId = `rm_${"r".repeat(26)}` as RoomId
const card = (letter: string): PlayerCard => ({
	userId: userId(letter),
	name: letter,
	avatarUrl: null,
	connected: true,
})
const setup = { rules: presetRules("klasik", 10), preset: "klasik" as const }
const invite = (letter: string): InviteIn => ({
	inviteId: inviteId(letter),
	from: card("f"),
	setup,
	expiresAt: 1000,
})
const out = (letter: string): InviteOut => ({
	inviteId: inviteId(letter),
	to: card("t"),
	setup,
	expiresAt: 1000,
})

/** A source a test drives by hand. */
const fakeSource = () => {
	let onEvent: (event: LobbyEvent) => void = () => {}
	const sent: Array<ClientMsg> = []
	let subscribed = 0
	let unsubscribed = 0
	const source: LobbySource = {
		subscribe: (listener) => {
			subscribed++
			onEvent = listener
			return () => {
				unsubscribed++
			}
		},
		send: (msg) => void sent.push(msg),
	}
	return {
		source,
		sent,
		counts: () => ({ subscribed, unsubscribed }),
		receive: (msg: ServerMsg) => onEvent({ kind: "message", msg }),
		connection: (state: "connecting" | "live" | "closed") => onEvent({ kind: "connection", state }),
	}
}

const rig = () => {
	const registry = AtomRegistry.make()
	const fake = fakeSource()
	const lobby = connectLobby(registry, fake.source)
	return { registry, fake, lobby, state: () => registry.get(lobbyAtom) }
}

/** The invite sound reads localStorage and plays through an AudioContext. The fakes count both. */
let sounds = fakeAudio()
const chimes = () => sounds.started.length
const storage = new Map<string, string>()
beforeEach(() => {
	sounds = fakeAudio()
	storage.clear()
	;(globalThis as Record<string, unknown>).localStorage = {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => void storage.set(key, value),
	}
	;(globalThis as Record<string, unknown>).AudioContext = class {
		constructor() {
			return sounds.context
		}
	}
	unlockAudio() // the first tap
})
afterEach(() => {
	closeAudio()
	delete (globalThis as Record<string, unknown>).localStorage
	delete (globalThis as Record<string, unknown>).AudioContext
	disconnectLobby()
})

describe("lobby store fold", () => {
	test("starts connecting and idle", () => {
		const { state } = rig()
		expect(state()).toEqual({
			connection: "connecting",
			status: "idle",
			invitesIn: [],
			inviteOut: null,
			notice: null,
			matchFound: null,
			origin: null,
			friendsVersion: 0,
		})
	})

	test("friends:changed counts a reason to fetch the friend list again, every time it comes", () => {
		const { fake, state } = rig()
		fake.receive(server["friends:changed"].make({}))
		expect(state().friendsVersion).toBe(1)
		fake.receive(server["friends:changed"].make({}))
		expect(state().friendsVersion).toBe(2)
	})

	test("a socket that comes back counts one too, because a message sent while it was down is lost; the first connect does not", () => {
		const { fake, state } = rig()
		fake.connection("live")
		expect(state().friendsVersion).toBe(0)
		fake.connection("connecting")
		expect(state().friendsVersion).toBe(0)
		fake.connection("live")
		expect(state().friendsVersion).toBe(1)
	})

	test("connection follows the socket", () => {
		const { fake, state } = rig()
		fake.connection("live")
		expect(state().connection).toBe("live")
		fake.connection("closed")
		expect(state().connection).toBe("closed")
	})

	test("lobby:status replaces status, invitesIn and inviteOut", () => {
		const { fake, state } = rig()
		fake.receive(server["invite:received"].make(invite("a")))
		fake.receive(
			server["lobby:status"].make({
				status: "inviting",
				invitesIn: [invite("b")],
				inviteOut: out("c"),
			}),
		)
		expect(state().status).toBe("inviting")
		expect(state().invitesIn).toEqual([invite("b")]) // a was stale
		expect(state().inviteOut).toEqual(out("c"))
	})

	test("invite:received adds, replaces by inviteId, and chimes once for a new invite", () => {
		const { fake, state } = rig()
		fake.receive(server["invite:received"].make(invite("a")))
		fake.receive(server["invite:received"].make({ ...invite("a"), expiresAt: 2000 }))
		fake.receive(server["invite:received"].make(invite("b")))
		expect(state().invitesIn.map((i) => [i.inviteId, i.expiresAt])).toEqual([
			[inviteId("a"), 2000],
			[inviteId("b"), 1000],
		])
		expect(chimes()).toBe(2)
	})

	test("invite:received is silent when the atom says muted but storage refuses the write", () => {
		;(globalThis as Record<string, unknown>).localStorage = {
			getItem: () => null,
			setItem: () => {
				throw new Error("SecurityError")
			},
		}
		const { registry, fake } = rig()
		registry.set(mutedAtom, true)
		fake.receive(server["invite:received"].make(invite("a")))
		expect(chimes()).toBe(0)
	})

	test("invite:received is silent while muted", () => {
		storage.set("damdaman:muted", "true")
		const { fake } = rig()
		fake.receive(server["invite:received"].make(invite("a")))
		expect(chimes()).toBe(0)
	})

	test("invite:closed on an invite received drops it and notes it as not mine", () => {
		const { fake, state } = rig()
		fake.receive(server["invite:received"].make(invite("a")))
		fake.receive(server["invite:received"].make(invite("b")))
		fake.receive(server["invite:closed"].make({ inviteId: inviteId("a"), reason: "expired" }))
		expect(state().invitesIn.map((i) => i.inviteId)).toEqual([inviteId("b")])
		expect(state().notice).toEqual({
			kind: "closed",
			inviteId: inviteId("a"),
			reason: "expired",
			mine: false,
		})
	})

	test("invite:closed on the player's own invite clears inviteOut and is mine", () => {
		const { fake, state } = rig()
		fake.receive(
			server["lobby:status"].make({ status: "inviting", invitesIn: [], inviteOut: out("o") }),
		)
		fake.receive(server["invite:closed"].make({ inviteId: inviteId("o"), reason: "declined" }))
		expect(state().inviteOut).toBeNull()
		expect(state().notice).toEqual({
			kind: "closed",
			inviteId: inviteId("o"),
			reason: "declined",
			mine: true,
		})
	})

	test("cancelling the player's own invite clears inviteOut and sets no notice", () => {
		const { fake, lobby, state } = rig()
		fake.receive(
			server["lobby:status"].make({ status: "inviting", invitesIn: [], inviteOut: out("o") }),
		)
		lobby.actions.cancelInvite(inviteId("o"))
		fake.receive(server["invite:closed"].make({ inviteId: inviteId("o"), reason: "cancelled" }))
		expect(state().inviteOut).toBeNull()
		expect(state().notice).toBeNull()
	})

	test("a cancel this tab did not ask for, such as a room that failed to start, is still a notice", () => {
		const { fake, state } = rig()
		fake.receive(
			server["lobby:status"].make({ status: "inviting", invitesIn: [], inviteOut: out("o") }),
		)
		fake.receive(server["invite:closed"].make({ inviteId: inviteId("o"), reason: "cancelled" }))
		expect(state().notice).toMatchObject({ kind: "closed", reason: "cancelled", mine: true })
	})

	test("invite:closed for another invite leaves inviteOut alone", () => {
		const { fake, state } = rig()
		fake.receive(
			server["lobby:status"].make({ status: "inviting", invitesIn: [], inviteOut: out("o") }),
		)
		fake.receive(server["invite:closed"].make({ inviteId: inviteId("x"), reason: "busy" }))
		expect(state().inviteOut).toEqual(out("o"))
	})

	test("every close reason of a received invite becomes a notice", () => {
		const { fake, state } = rig()
		for (const reason of [
			"declined",
			"expired",
			"cancelled",
			"busy",
			"accepted_elsewhere",
		] as const) {
			fake.receive(server["invite:closed"].make({ inviteId: inviteId("a"), reason }))
			expect(state().notice).toMatchObject({ kind: "closed", reason })
		}
	})

	test("match:found sets matchFound, again on a resend, and clearMatchFound clears it", () => {
		const { fake, lobby, state } = rig()
		fake.receive(server["match:found"].make({ roomId, opponent: card("o") }))
		fake.receive(server["match:found"].make({ roomId, opponent: card("o") }))
		expect(state().matchFound).toEqual({ roomId, opponent: card("o") })
		lobby.actions.clearMatchFound()
		expect(state().matchFound).toBeNull()
	})

	test("error sets a notice and dismissNotice clears it", () => {
		const { fake, lobby, state } = rig()
		fake.receive(server.error.make({ tag: "InviteClosed", message: "gone" }))
		expect(state().notice).toEqual({ kind: "error", tag: "InviteClosed", message: "gone" })
		lobby.actions.dismissNotice()
		expect(state().notice).toBeNull()
	})

	test("room messages are ignored", () => {
		const { fake, state } = rig()
		const before = state()
		fake.receive(server["game:draw_offered"].make({ seq: 1, by: "A" }))
		expect(state()).toBe(before)
	})
})

describe("lobby actions", () => {
	test("each action sends its ClientMsg", () => {
		const { fake, lobby } = rig()
		const a = lobby.actions
		a.joinQueue(10, "klasik")
		a.leaveQueue()
		a.sendInvite(userId("t"), setup)
		a.cancelInvite(inviteId("a"))
		a.acceptInvite(inviteId("b"))
		a.declineInvite(inviteId("c"))
		expect(fake.sent).toEqual([
			client["queue:join"].make({ mode: 10, preset: "klasik" }),
			client["queue:leave"].make({}),
			client["invite:send"].make({ to: userId("t"), setup }),
			client["invite:cancel"].make({ inviteId: inviteId("a") }),
			client["invite:accept"].make({ inviteId: inviteId("b") }),
			client["invite:decline"].make({ inviteId: inviteId("c") }),
		])
	})

	test("dismissNotice and clearMatchFound send nothing", () => {
		const { fake, lobby } = rig()
		lobby.actions.dismissNotice()
		lobby.actions.clearMatchFound()
		expect(fake.sent).toEqual([])
	})

	test("dispose unsubscribes and resets the state", () => {
		const { fake, lobby, state } = rig()
		fake.receive(server.error.make({ tag: "x", message: "y" }))
		lobby.dispose()
		expect(fake.counts().unsubscribed).toBe(1)
		expect(state().notice).toBeNull()
	})
})

describe("openLobby", () => {
	test("opens one socket however often it is called (StrictMode)", () => {
		const registry = AtomRegistry.make()
		const fake = fakeSource()
		openLobby(registry, () => fake.source)
		openLobby(registry, () => fake.source)
		expect(fake.counts()).toEqual({ subscribed: 1, unsubscribed: 0 })
	})

	test("disconnectLobby closes it and the next call opens a new one", () => {
		const registry = AtomRegistry.make()
		const fake = fakeSource()
		openLobby(registry, () => fake.source)
		disconnectLobby()
		expect(fake.counts().unsubscribed).toBe(1)
		openLobby(registry, () => fake.source)
		expect(fake.counts().subscribed).toBe(2)
	})

	test("a connection that stopped for good is replaced by the next call", () => {
		const registry = AtomRegistry.make()
		const first = fakeSource()
		openLobby(registry, () => first.source)
		first.connection("closed")
		const second = fakeSource()
		openLobby(registry, () => second.source)
		expect(first.counts().unsubscribed).toBe(1)
		expect(second.counts().subscribed).toBe(1)
		expect(registry.get(lobbyAtom).connection).toBe("connecting")
	})

	test("lobbyActions do nothing before the lobby opens, then follow each connection", () => {
		const registry = AtomRegistry.make()
		expect(() => lobbyActions.leaveQueue()).not.toThrow()
		const first = fakeSource()
		openLobby(registry, () => first.source)
		lobbyActions.leaveQueue()
		expect(first.sent).toEqual([client["queue:leave"].make({})])
		disconnectLobby()
		const second = fakeSource()
		openLobby(registry, () => second.source)
		lobbyActions.leaveQueue()
		expect(second.sent).toEqual([client["queue:leave"].make({})])
		expect(first.sent).toHaveLength(1)
	})
})

describe("how a match starts", () => {
	test("the store keeps the last thing this browser did that can start one", () => {
		const { state, lobby } = rig()
		lobby.actions.joinQueue(10, "klasik")
		expect(state().origin).toEqual({ kind: "queue", mode: 10, preset: "klasik" })
		lobby.actions.sendInvite(userId("t"), setup)
		expect(state().origin).toEqual({ kind: "invite" })
		lobby.actions.joinQueue(16, "klasik")
		lobby.actions.acceptInvite(inviteId("b"))
		expect(state().origin).toEqual({ kind: "invite" })
	})
})

describe("sound", () => {
	test("mutedAtom starts from the saved settings and writes back to them", () => {
		storage.set("damdaman:settings", JSON.stringify({ muted: true }))
		const registry = AtomRegistry.make()
		expect(registry.get(mutedAtom)).toBe(true)
		registry.set(mutedAtom, false)
		expect(registry.get(mutedAtom)).toBe(false)
		expect(JSON.parse(storage.get("damdaman:settings") ?? "null").muted).toBe(false)
	})

	test("mutedAtom is off by default", () => {
		expect(AtomRegistry.make().get(mutedAtom)).toBe(false)
	})

	test("playInviteSound never throws: no AudioContext, or storage that throws", () => {
		closeAudio()
		delete (globalThis as Record<string, unknown>).AudioContext
		expect(() => playInviteSound()).not.toThrow()
		;(globalThis as Record<string, unknown>).localStorage = {
			getItem: () => {
				throw new Error("SecurityError")
			},
		}
		expect(() => playInviteSound()).not.toThrow()
	})
})
