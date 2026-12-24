import { afterEach, describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import {
	acceptRequest,
	deleteRequest,
	fetchFriends,
	fetchStats,
	removeFriend,
	sendRequest,
} from "../src/friends/api"
import { relationIn } from "../src/friends/relation"
import { failure, stubFetch } from "./fake-fetch"

const userId = (letter: string) => `us_${letter.repeat(26)}` as UserId
const card = (letter: string) => ({
	userId: userId(letter),
	name: `Player ${letter}`,
	username: `player_${letter}`,
	avatarUrl: null,
})
const list = {
	friends: [{ ...card("f"), presence: "online" as const, invitable: true }],
	incoming: [card("i")],
	outgoing: [card("o")],
}

let stub: ReturnType<typeof stubFetch> | undefined
afterEach(() => stub?.restore())

describe("relationIn", () => {
	test("the loaded lists are the truth, and a player in none of them is none", () => {
		expect(relationIn(list, userId("f"), "none")).toBe("friends")
		expect(relationIn(list, userId("i"), "none")).toBe("incoming")
		expect(relationIn(list, userId("o"), "friends")).toBe("outgoing")
		expect(relationIn(list, userId("x"), "friends")).toBe("none")
	})

	test("before the lists load, the search's own answer stands", () => {
		expect(relationIn(null, userId("x"), "outgoing")).toBe("outgoing")
	})
})

describe("fetchFriends", () => {
	test("decodes the three lists", async () => {
		stub = stubFetch(() => Response.json(list))
		expect(await fetchFriends()).toEqual({ kind: "list", list })
		expect(stub.asked[0]!.url.pathname).toBe("/api/friends")
	})

	test("a 401 is signed out, other failures are unavailable", async () => {
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await fetchFriends()).toEqual({ kind: "signedOut" })
		stub?.restore()
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await fetchFriends()).toEqual({ kind: "unavailable" })
		stub?.restore()
		stub = stubFetch(() => new TypeError("offline"))
		expect(await fetchFriends()).toEqual({ kind: "unavailable" })
	})
})

describe("the writes", () => {
	test("each one calls its route", async () => {
		stub = stubFetch(() => new Response(null, { status: 204 }))
		const id = userId("b")
		expect(await sendRequest(id)).toBe("ok")
		expect(await acceptRequest(id)).toBe("ok")
		expect(await deleteRequest(id)).toBe("ok")
		expect(await removeFriend(id)).toBe("ok")
		expect(stub.asked.map((one) => `${one.method} ${one.url.pathname}`)).toEqual([
			"POST /api/friends/requests",
			`POST /api/friends/requests/${id}/accept`,
			`DELETE /api/friends/requests/${id}`,
			`DELETE /api/friends/${id}`,
		])
		expect(JSON.parse(stub.asked[0]!.body!)).toEqual({ userId: id })
	})

	test("send tells a limit, the rate limit, a missing player and a friend already apart", async () => {
		const answers = [
			[() => failure(Api.FriendLimit, new Api.FriendLimit(), 409), "limit"],
			[() => failure(Api.RateLimited, new Api.RateLimited(), 429), "rate_limited"],
			[() => failure(Api.NotFound, new Api.NotFound(), 404), "gone"],
			[() => failure(Api.AlreadyFriends, new Api.AlreadyFriends(), 409), "already"],
			[() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401), "signed_out"],
			[() => failure(Api.D1Failed, new Api.D1Failed(), 503), "failed"],
		] as const
		for (const [response, expected] of answers) {
			stub = stubFetch(response)
			expect(await sendRequest(userId("b"))).toBe(expected)
			stub?.restore()
		}
		stub = stubFetch(() => new TypeError("offline"))
		expect(await sendRequest(userId("b"))).toBe("failed")
	})

	test("accept says gone for no request and limit for a full list", async () => {
		stub = stubFetch(() => failure(Api.NotFound, new Api.NotFound(), 404))
		expect(await acceptRequest(userId("b"))).toBe("gone")
		stub?.restore()
		stub = stubFetch(() => failure(Api.FriendLimit, new Api.FriendLimit(), 409))
		expect(await acceptRequest(userId("b"))).toBe("limit")
	})

	test("a refused Origin is a failure", async () => {
		stub = stubFetch(() => failure(Api.BadOrigin, new Api.BadOrigin(), 403))
		expect(await removeFriend(userId("b"))).toBe("failed")
	})
})

describe("fetchStats", () => {
	const stats: Api.FriendStats = {
		overall: { win: 2, loss: 1, draw: 0 },
		headToHead: { win: 1, loss: 1, draw: 0 },
		title: "rahwana",
	}

	test("decodes the record and the head to head", async () => {
		stub = stubFetch(() => Response.json(stats))
		expect(await fetchStats(userId("f"))).toEqual({ kind: "stats", stats })
		expect(stub.asked[0]!.url.pathname).toBe(`/api/friends/${userId("f")}/stats`)
	})

	test("NotFriends, a 401 and any other failure are told apart", async () => {
		stub = stubFetch(() => failure(Api.NotFriends, new Api.NotFriends(), 403))
		expect(await fetchStats(userId("f"))).toEqual({ kind: "notFriends" })
		stub?.restore()
		stub = stubFetch(() => failure(Api.NotSignedIn, new Api.NotSignedIn(), 401))
		expect(await fetchStats(userId("f"))).toEqual({ kind: "signedOut" })
		stub?.restore()
		stub = stubFetch(() => failure(Api.D1Failed, new Api.D1Failed(), 503))
		expect(await fetchStats(userId("f"))).toEqual({ kind: "unavailable" })
	})
})
