import { afterEach, expect, test } from "bun:test"
import type { UserId } from "@damdaman/protocol"
import { meCache } from "../src/auth/cache"
import type { Me } from "../src/auth/api"
import { refreshMe } from "../src/auth/use-me"
import { stubFetch } from "./fake-fetch"

const me: Me = {
	userId: `us_${"a".repeat(26)}` as UserId,
	name: "Sekar",
	avatarUrl: null,
	provider: null,
	username: null,
	rated: false,
	title: null,
}

let stub: ReturnType<typeof stubFetch>
afterEach(() => {
	stub.restore()
	meCache.clear()
})

const slow = () => {
	let answer: (response: Response) => void = () => {}
	const late = new Promise<Response>((resolve) => {
		answer = resolve
	})
	stub = stubFetch(() => late as never)
	return async () => {
		answer(Response.json(me))
		await late
		await Bun.sleep(10)
	}
}

test("a fetchMe in flight when markRated runs does not bring rated: false back", async () => {
	meCache.save(me)
	const arrive = slow()
	const shown: Array<Me> = []
	refreshMe((fresh) => shown.push(fresh))
	meCache.markRated()
	await arrive()
	expect(shown).toEqual([])
	expect(meCache.get()?.rated).toBe(true)
})

test("a fetchMe in flight when a title is worn does not bring the old one back", async () => {
	meCache.save(me)
	const arrive = slow()
	const shown: Array<Me> = []
	refreshMe((fresh) => shown.push(fresh))
	meCache.wear("jago")
	await arrive()
	expect(shown).toEqual([])
	expect(meCache.get()?.title).toBe("jago")
})

test("a fetchMe with no edit in between is taken", async () => {
	meCache.save(me)
	const arrive = slow()
	const shown: Array<Me> = []
	refreshMe((fresh) => shown.push(fresh))
	await arrive()
	expect(shown).toEqual([me])
})

test("an answer after the stop is dropped", async () => {
	const arrive = slow()
	const shown: Array<Me> = []
	refreshMe((fresh) => shown.push(fresh))()
	await arrive()
	expect(shown).toEqual([])
	expect(meCache.get()).toBeNull()
})
