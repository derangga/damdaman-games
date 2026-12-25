import { afterEach, describe, expect, test } from "bun:test"
import type { Api, ComputerLevel, Title, UserId } from "@damdaman/protocol"
import { renderToString } from "@solidjs/web"
import { meCache } from "../src/auth/cache"
import { AsyncData, dataOf } from "../src/net/async-data"
import { titlesCache } from "../src/titles/cache"
import { createTitles } from "../src/titles/use-titles"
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
		titlesCache.clear()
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
		titlesCache.save({ unlocked: [{ title: "tuyul", unlockedAt: 1 }], wearing: "tuyul" })
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await wearTitle("jago")).toBe("worn")
		expect(meCache.get()?.title).toBe("jago")
		// From the card, a title newer than the held list is worn and unlocked there too.
		expect(titlesCache.get()?.wearing).toBe("jago")
		expect(titlesCache.get()?.unlocked.map((each) => each.title)).toEqual(["tuyul", "jago"])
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
			list: AsyncData.Success({ data: titles }),
			saving: false,
			failed: false,
			onWear: noop,
			onRetry: noop,
			...props,
		}),
	)

describe("the Titles screen", () => {
	test("loading", () => {
		const shown = screen({ list: AsyncData.Loading() })
		expect(shown).toContain('aria-busy="true"')
		expect(shown).toContain("Loading your titles")
	})

	test("a failed load is an alert with a retry", () => {
		const shown = screen({ list: AsyncData.Failure({ error: "unavailable" }) })
		expect(shown).toContain('role="alert"')
		expect(shown).toContain("We could not load your titles.")
		expect(shown).toContain("Try again")
	})

	test("none yet still lists all 11, locked", () => {
		const shown = screen({
			list: AsyncData.Success({ data: { unlocked: [], wearing: null } }),
		})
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
		const shown = screen({ list: AsyncData.Success({ data: { ...titles, wearing: null } }) })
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

/** A screen whose GETs and PUT answer when the test says, in any order. */
const opened = () => {
	const gets: Array<(answer: Api.Titles | null) => void> = []
	let put: (result: "worn" | "failed") => void = noop
	const screenState = createTitles(
		{
			fetch: () =>
				new Promise((resolve) => {
					gets.push(resolve)
				}),
			wear: async (title) => {
				const result = await new Promise<"worn" | "failed">((resolve) => {
					put = resolve
				})
				// As `wearTitle` does.
				if (result === "worn") {
					titlesCache.wear(title)
				}
				return result
			},
		},
		noop,
	)
	screenState.open()
	const settle = () => Bun.sleep(0)
	return {
		...screenState,
		gets,
		list: () => screenState.state().list,
		get: async (index: number, answer: Api.Titles | null) => {
			gets[index]?.(answer)
			await settle()
		},
		put: async (result: "worn" | "failed") => {
			put(result)
			await settle()
		},
	}
}

describe("the Titles list between visits", () => {
	afterEach(() => titlesCache.clear())
	const worn: Api.Titles = { ...titles, wearing: "buto" }

	test("a first load is Loading, then the list", async () => {
		const page = opened()
		expect(page.list()).toEqual(AsyncData.Loading())
		await page.get(0, titles)
		expect(page.list()).toEqual(AsyncData.Success({ data: titles }))
		expect(titlesCache.get()).toEqual(titles)
	})

	test("a failed first load is a Failure, and a retry loads again", async () => {
		const page = opened()
		await page.get(0, null)
		expect(page.list()._tag).toBe("Failure")
		page.retry()
		expect(page.list()._tag).toBe("Loading")
		await page.get(1, titles)
		expect(page.list()._tag).toBe("Success")
	})

	test("a held list shows at once and is refreshed", async () => {
		titlesCache.save(titles)
		const page = opened()
		expect(page.list()).toEqual(AsyncData.Refreshing({ data: titles }))
		await page.get(0, worn)
		expect(page.list()).toEqual(AsyncData.Success({ data: worn }))
	})

	test("a failed refresh keeps the list with the note", async () => {
		titlesCache.save(titles)
		const page = opened()
		await page.get(0, null)
		expect(page.list()).toEqual(AsyncData.Stale({ data: titles, error: "unavailable" }))
		const shown = screen({ list: page.list() })
		expect(shown).toContain('role="alert"')
		expect(shown).toContain("may be out of date")
		expect(shown).toContain("Take it off")
	})

	test("an older answer is dropped once a retry is out", async () => {
		titlesCache.save(titles)
		const page = opened()
		page.retry()
		await page.get(1, worn)
		await page.get(0, titles)
		expect(dataOf(page.list())).toEqual(worn)
	})

	test("an answer before the wear succeeds does not undo it", async () => {
		titlesCache.save(titles)
		const page = opened()
		const wearing = page.wear("buto")
		await page.get(0, titles)
		await page.put("worn")
		expect(await wearing).toBe("worn")
		expect(dataOf(page.list())?.wearing).toBe("buto")
		expect(titlesCache.get()?.wearing).toBe("buto")
	})

	test("an answer after the wear to a request sent before it is asked again", async () => {
		titlesCache.save(titles)
		const page = opened()
		void page.wear("buto")
		await page.put("worn")
		await page.get(0, titles)
		expect(dataOf(page.list())?.wearing).toBe("buto")
		expect(titlesCache.get()?.wearing).toBe("buto")
		expect(page.gets).toHaveLength(2)
		await page.get(1, worn)
		expect(page.list()).toEqual(AsyncData.Success({ data: worn }))
	})

	test("a wear that lands after leaving and coming back shows on the new screen", async () => {
		titlesCache.save(titles)
		const before = opened()
		void before.wear("buto")
		before.leave()
		const page = opened()
		await page.get(0, titles)
		await before.put("worn")
		expect(page.list()).toEqual(AsyncData.Success({ data: worn }))
	})

	test("a refresh that fails after such a wear keeps the new title", async () => {
		titlesCache.save(titles)
		const before = opened()
		void before.wear("buto")
		before.leave()
		const page = opened()
		await before.put("worn")
		await page.get(0, titles)
		await page.get(1, null)
		expect(page.list()).toEqual(AsyncData.Stale({ data: worn, error: "unavailable" }))
	})

	test("an answer after leaving or after a sign-out is not saved", async () => {
		const left = opened()
		left.leave()
		await left.get(0, titles)
		expect(titlesCache.get()).toBeNull()
		const signedOut = opened()
		titlesCache.clear()
		await signedOut.get(0, titles)
		expect(titlesCache.get()).toBeNull()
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

	test("a card that could not be worn is an alert and stays", () => {
		const shown = renderToString(
			h(NewTitleCard, { title: "rahwana", failed: true, saving: false, onWear: noop }),
		)
		expect(shown).toContain("We could not change your title.")
		expect(shown).toContain("Wear it")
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
