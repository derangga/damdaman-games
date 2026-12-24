import { afterEach, describe, expect, test } from "bun:test"
import type { Api, ComputerLevel, Title, UserId } from "@damdaman/protocol"
import { renderToString } from "@solidjs/web"
import { meCache } from "../src/auth/cache"
import { connectMatch, newTitlesAtom } from "../src/match/store"
import { defaultSetup, localSource } from "../src/match/local-source"
import { MatchEvent } from "../src/match/types"
import {
	adoptPending,
	claimWin,
	dropUnowned,
	readPending,
	sendPending,
} from "../src/titles/pending"
import { beatComputer, fetchTitles, wearTitle } from "../src/titles/api"
import { AtomRegistry } from "effect/reactivity"
import { stubFetch } from "./fake-fetch"
import { h } from "./render"

// The router reads `window.location` when it loads.
const location = { pathname: "/", search: "", href: "http://x/", origin: "http://x" }
Object.defineProperty(globalThis, "window", { value: { location }, configurable: true })
const { TitlesView } = await import("../src/app/SettingsTitles")
const { NewTitleCard, NewTitles } = await import("../src/titles/NewTitles")

const userId = `us_${"a".repeat(26)}` as UserId
const noop = () => {}

const storage = (initial?: string) => {
	const held = new Map<string, string>(
		initial === undefined ? [] : [[`damdaman:titles:${userId}`, initial]],
	)
	return {
		getItem: (key: string) => held.get(key) ?? null,
		setItem: (key: string, value: string) => void held.set(key, value),
	}
}

/** Answers with `unlocked`, or fails while it is null. Keeps what was asked. */
const sender = (unlocked: ReadonlyArray<Title> | null) => {
	const sent: Array<ComputerLevel> = []
	return {
		sent,
		send: (level: ComputerLevel) => {
			sent.push(level)
			return Promise.resolve(unlocked)
		},
	}
}

const win = (
	store: ReturnType<typeof storage>,
	send: ReturnType<typeof sender>["send"],
	guest = false,
) =>
	claimWin("hard", {
		guest,
		signedIn: true,
		userId: () => Promise.resolve(userId),
		send,
		storage: store,
	})

describe("a computer win", () => {
	test("is sent once and then forgotten", async () => {
		const store = storage()
		const { sent, send } = sender(["rahwana"])
		expect(await win(store, send)).toEqual(["rahwana"])
		expect(sent).toEqual(["hard"])
		expect(readPending(userId, store)).toEqual([])
	})

	test("is kept after a failure and sent on a later visit", async () => {
		const store = storage()
		expect(await win(store, sender(null).send)).toEqual([])
		expect(readPending(userId, store)).toEqual(["hard"])
		const later = sender(["rahwana"])
		await sendPending(userId, readPending(userId, store), later.send, store)
		expect(later.sent).toEqual(["hard"])
		expect(readPending(userId, store)).toEqual([])
	})

	test("is neither saved nor sent for a guest", async () => {
		const store = storage()
		const { sent, send } = sender(["rahwana"])
		expect(await win(store, send, true)).toEqual([])
		expect(sent).toEqual([])
		expect(readPending(userId, store)).toEqual([])
	})

	test("waits for the player's id when this visit could not load it", async () => {
		const store = storage()
		const { sent, send } = sender(["rahwana"])
		const offline = { guest: false, userId: () => Promise.resolve(null), send, storage: store }
		await claimWin("hard", { ...offline, signedIn: false })
		expect(readPending(null, store)).toEqual([])
		await claimWin("hard", { ...offline, signedIn: true })
		expect(sent).toEqual([])
		adoptPending(userId, store)
		expect(readPending(userId, store)).toEqual(["hard"])
		expect(readPending(null, store)).toEqual([])
	})

	test("without an id is dropped at sign-out, so the next player does not get it", async () => {
		const store = storage(JSON.stringify(["easy"]))
		await claimWin("hard", {
			guest: false,
			signedIn: true,
			userId: () => Promise.resolve(null),
			send: sender(null).send,
			storage: store,
		})
		dropUnowned(store)
		adoptPending(userId, store)
		expect(readPending(userId, store)).toEqual(["easy"])
	})

	test("two sends at once lose nothing the server did not take", async () => {
		const store = storage(JSON.stringify(["easy", "medium"]))
		await Promise.all([
			sendPending(userId, ["easy"], sender([]).send, store),
			sendPending(userId, ["medium"], sender(null).send, store),
		])
		expect(readPending(userId, store)).toEqual(["medium"])
	})

	test("bad or throwing storage reads as empty, and the win is still sent", async () => {
		expect(readPending(userId, storage("not json"))).toEqual([])
		expect(readPending(userId, storage(JSON.stringify(["impossible"])))).toEqual([])
		const broken = {
			getItem: (): string => {
				throw new Error("blocked")
			},
			setItem: () => {
				throw new Error("blocked")
			},
		}
		expect(await win(broken, sender(["rahwana"]).send)).toEqual(["rahwana"])
	})
})

describe("the title routes", () => {
	let stub: ReturnType<typeof stubFetch>
	afterEach(() => {
		stub.restore()
		meCache.clear()
	})

	test("a failed request is a plain value", async () => {
		stub = stubFetch(() => new Error("offline"))
		expect(await fetchTitles()).toBeNull()
		expect(await wearTitle("jago")).toBe("failed")
		expect(await beatComputer("easy")).toBeNull()
	})

	test("wearing a title updates the cached player", async () => {
		meCache.save({
			userId,
			name: "Sekar",
			avatarUrl: null,
			provider: null,
			username: null,
			rated: false,
			title: null,
		})
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await wearTitle("jago")).toBe("worn")
		expect(meCache.get()?.title).toBe("jago")
		expect(stub.asked[0]?.body).toBe(JSON.stringify({ title: "jago" }))
	})
})

const titles: Api.Titles = {
	unlocked: [
		{ title: "tuyul", unlockedAt: 1 },
		{ title: "buto", unlockedAt: 2 },
	],
	wearing: "tuyul",
}
const screen = (props: Partial<Parameters<typeof TitlesView>[0]>) =>
	renderToString(
		h(TitlesView, {
			state: { kind: "ready", titles },
			saving: false,
			failed: false,
			onWear: noop,
			onRetry: noop,
			...props,
		}),
	)

describe("the Titles screen", () => {
	test("loading", () => {
		const shown = screen({ state: { kind: "loading" } })
		expect(shown).toContain('aria-busy="true"')
		expect(shown).toContain("Loading your titles")
	})

	test("a failed load is an alert with a retry", () => {
		const shown = screen({ state: { kind: "failed" } })
		expect(shown).toContain('role="alert"')
		expect(shown).toContain("We could not load your titles.")
		expect(shown).toContain("Try again")
	})

	test("none yet still lists all 11, locked", () => {
		const shown = screen({ state: { kind: "ready", titles: { unlocked: [], wearing: null } } })
		expect(shown).toContain("No titles yet.")
		expect(shown.match(/data-locked="true"/g)).toHaveLength(11)
		expect(shown.match(/>Locked</g)).toHaveLength(11)
		expect(shown).not.toContain("<button")
	})

	test("the worn title can be taken off, another earned one worn, and the rest are locked", () => {
		const shown = screen({})
		expect(shown).toContain("Friends and opponents see")
		expect(shown).toContain("Take it off")
		expect(shown).toContain("Wearing")
		expect(shown).toContain('aria-label="Wear Buto Breaker"')
		expect(shown).not.toContain('aria-label="Wear Tuyul Catcher"')
		expect(shown.match(/data-locked="true"/g)).toHaveLength(9)
	})

	test("after taking it off the screen says none is worn", () => {
		const shown = screen({ state: { kind: "ready", titles: { ...titles, wearing: null } } })
		expect(shown).toContain("You are not wearing a title.")
		expect(shown).toContain('aria-label="Wear Tuyul Catcher"')
		expect(shown).not.toContain("Take it off")
	})

	test("buttons are off while saving, and a failed change is an alert with the old title kept", () => {
		expect(screen({ saving: true }).match(/<button[^>]*disabled/g)).toHaveLength(2)
		const shown = screen({ failed: true })
		expect(shown).toContain("We could not change your title.")
		expect(shown).toContain("Take it off")
	})
})

describe("the new title cards", () => {
	test("one card for each title, with how it was earned", () => {
		const shown = renderToString(h(NewTitles, { titles: ["rahwana", "jago"] }))
		expect(shown.match(/New title/g)).toHaveLength(2)
		expect(shown).toContain("Beat the hard computer")
		expect(shown).toContain("Beat 10 different players")
		expect(shown.match(/Wear it/g)).toHaveLength(2)
	})

	test("a worn card says so, and a failed one is an alert", () => {
		const card = (worn: boolean, failed: boolean) =>
			renderToString(
				h(NewTitleCard, { title: "rahwana", worn, failed, saving: false, onWear: noop }),
			)
		expect(card(true, false)).toContain("Wearing")
		expect(card(false, true)).toContain("We could not change your title.")
	})

	test("the store holds what the room unlocked, and a new match starts empty", () => {
		const registry = AtomRegistry.make()
		const local = localSource(defaultSetup, "A")
		let emit: (event: MatchEvent) => void = noop
		connectMatch(registry, {
			...local,
			subscribe: (onEvent) => {
				emit = onEvent
				return noop
			},
		})
		emit(MatchEvent.titles({ unlocked: ["jago"] }))
		expect(registry.get(newTitlesAtom)).toEqual(["jago"])
		connectMatch(registry, local)
		expect(registry.get(newTitlesAtom)).toEqual([])
	})
})
