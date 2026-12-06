import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { devSignIn, fetchMe, logout, startDevMatch } from "../src/auth/api"

const answer = (body: string) =>
	spyOn(globalThis, "fetch").mockImplementation(
		Object.assign(async () => new Response(body), { preconnect: fetch.preconnect }),
	)

describe("a 200 whose body is not JSON", () => {
	let fetched: ReturnType<typeof answer>
	afterEach(() => fetched.mockRestore())

	test("fetchMe counts it as signed out", async () => {
		fetched = answer("<html>")
		expect(await fetchMe()).toBeNull()
	})

	test("startDevMatch counts it as failed", async () => {
		fetched = answer("<html>")
		expect(await startDevMatch("us_x")).toBeNull()
	})
})

describe("logout", () => {
	let fetched: ReturnType<typeof answer>
	afterEach(() => fetched.mockRestore())

	const reply = (impl: () => Promise<Response>) =>
		spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(impl, { preconnect: fetch.preconnect }),
		)

	test("a 204 is success", async () => {
		fetched = reply(async () => new Response(null, { status: 204 }))
		expect(await logout()).toBe(true)
		expect(fetched).toHaveBeenCalledWith("/auth/logout", { method: "POST" })
	})

	test("a 503 is a failure", async () => {
		fetched = reply(async () => new Response('{"error":"D1Failed"}', { status: 503 }))
		expect(await logout()).toBe(false)
	})

	test("a network error is a failure, not a throw", async () => {
		fetched = reply(async () => {
			throw new TypeError("offline")
		})
		expect(await logout()).toBe(false)
	})
})

describe("a network error in the dev forms", () => {
	let fetched: ReturnType<typeof answer>
	afterEach(() => fetched.mockRestore())

	test("devSignIn and startDevMatch count it as failed", async () => {
		fetched = spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(
				async () => {
					throw new TypeError("offline")
				},
				{ preconnect: fetch.preconnect },
			),
		)
		expect(await devSignIn("alice")).toBe(false)
		expect(await startDevMatch("us_x")).toBeNull()
	})
})
