import { afterEach, describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { RoomId, UserId } from "@damdaman/protocol"
import { devSignIn, fetchMe, logout, startDevMatch } from "../src/auth/api"
import { failure, stubFetch } from "./fake-fetch"

const userId = `us_${"a".repeat(26)}` as UserId
const roomId = `rm_${"b".repeat(26)}` as RoomId
const me = { userId, name: "Sekar", avatarUrl: null, provider: "google" as const }

let stub: ReturnType<typeof stubFetch>
afterEach(() => stub.restore())

describe("fetchMe", () => {
	test("decodes the user from /api/me", async () => {
		stub = stubFetch(() => Response.json(me))
		expect(await fetchMe()).toEqual(me)
		expect(stub.asked[0]).toMatchObject({ method: "GET" })
		expect(stub.asked[0]!.url.pathname).toBe("/api/me")
	})

	test("a 401 is signed out", async () => {
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await fetchMe()).toBeNull()
	})

	test("a 200 whose body is not JSON counts as signed out", async () => {
		stub = stubFetch(() => new Response("<html>"))
		expect(await fetchMe()).toBeNull()
	})

	test("a network error is signed out, not a throw", async () => {
		stub = stubFetch(() => new TypeError("offline"))
		expect(await fetchMe()).toBeNull()
	})
})

describe("startDevMatch", () => {
	test("posts the opponent and returns the room", async () => {
		stub = stubFetch(() => Response.json({ roomId }))
		expect(await startDevMatch(userId)).toBe(roomId)
		expect(stub.asked[0]).toMatchObject({ method: "POST" })
		expect(stub.asked[0]!.url.pathname).toBe("/api/dev/match")
		expect(JSON.parse(stub.asked[0]!.body!)).toEqual({ opponent: userId })
	})

	test("a 200 whose body is not JSON counts as failed", async () => {
		stub = stubFetch(() => new Response("<html>"))
		expect(await startDevMatch(userId)).toBeNull()
	})

	test("a 502 and a network error count as failed", async () => {
		stub = stubFetch(() => failure(Api.RoomUnavailable, new Api.RoomUnavailable(), 502))
		expect(await startDevMatch(userId)).toBeNull()
		stub.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await startDevMatch(userId)).toBeNull()
	})

	test("an opponent that is no user id never reaches the Worker", async () => {
		stub = stubFetch(() => Response.json({ roomId }))
		expect(await startDevMatch("not-a-user")).toBeNull()
		expect(stub.asked).toHaveLength(0)
	})
})

describe("devSignIn", () => {
	test("posts the name", async () => {
		stub = stubFetch(() => Response.json({ userId, name: "alice" }))
		expect(await devSignIn("alice")).toBe(true)
		expect(stub.asked[0]!.url.pathname).toBe("/auth/dev")
		expect(JSON.parse(stub.asked[0]!.body!)).toEqual({ name: "alice" })
	})

	test("a 404 (a deployed stage) and a network error are failed", async () => {
		stub = stubFetch(() => new Response(null, { status: 404 }))
		expect(await devSignIn("alice")).toBe(false)
		stub.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await devSignIn("alice")).toBe(false)
	})
})

describe("logout", () => {
	test("a 204 is success", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await logout()).toBe(true)
		expect(stub.asked[0]).toMatchObject({ method: "POST" })
		expect(stub.asked[0]!.url.pathname).toBe("/auth/logout")
	})

	test("a 503 is a failure", async () => {
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await logout()).toBe(false)
	})

	test("a network error is a failure, not a throw", async () => {
		stub = stubFetch(() => new TypeError("offline"))
		expect(await logout()).toBe(false)
	})
})
