import { afterEach, describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { RoomId, UserId } from "@damdaman/protocol"
import { devSignIn, fetchMe, logout, searchUser, setUsername, startDevMatch } from "../src/auth/api"
import { failure, stubFetch } from "./fake-fetch"

const userId = `us_${"a".repeat(26)}` as UserId
const roomId = `rm_${"b".repeat(26)}` as RoomId
const me = {
	userId,
	name: "Sekar",
	avatarUrl: null,
	provider: "google" as const,
	username: "sekar",
	rated: false,
	title: null,
}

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

describe("setUsername", () => {
	test("a 204 is saved, sent as PATCH /api/me/username with the name", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		expect(await setUsername("sekar_9")).toBe("saved")
		expect(stub.asked[0]).toMatchObject({ method: "PATCH", body: '{"username":"sekar_9"}' })
		expect(stub.asked[0]!.url.pathname).toBe("/api/me/username")
	})

	test("a 409 is taken", async () => {
		stub = stubFetch(() => failure(Api.UsernameTaken, new Api.UsernameTaken(), 409))
		expect(await setUsername("budi")).toBe("taken")
	})

	test.each([
		["400", () => new Response(null, { status: 400 })],
		["403", () => failure(Api.BadOrigin, new Api.BadOrigin(), 403)],
		["503", () => failure(Api.D1Failed, new Api.D1Failed(), 503)],
		["a network error", () => new TypeError("offline")],
	])("%s is failed, not a throw", async (_, answer) => {
		stub = stubFetch(answer)
		expect(await setUsername("budi")).toBe("failed")
	})
})

describe("searchUser", () => {
	const card = {
		userId,
		name: "Budi",
		username: "budi",
		avatarUrl: null,
		relation: "none" as const,
	}

	test("sends the name as the query and decodes the card", async () => {
		stub = stubFetch(() => Response.json(card))
		expect(await searchUser("budi")).toEqual(card)
		expect(stub.asked[0]!.url.pathname).toBe("/api/users/search")
		expect(stub.asked[0]!.url.searchParams.get("username")).toBe("budi")
	})

	test("nobody is null", async () => {
		stub = stubFetch(() => Response.json(null))
		expect(await searchUser("nobody")).toBeNull()
	})

	test("a 429 is rate_limited, and other failures are failed", async () => {
		stub = stubFetch(() => failure(Api.RateLimited, new Api.RateLimited(), 429))
		expect(await searchUser("budi")).toBe("rate_limited")
		stub.restore()
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await searchUser("budi")).toBe("failed")
		stub.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await searchUser("budi")).toBe("failed")
	})
})
