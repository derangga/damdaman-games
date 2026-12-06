import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { fetchMe, startDevMatch } from "../src/auth/api"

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
