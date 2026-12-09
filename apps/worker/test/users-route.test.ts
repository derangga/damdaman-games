import { describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { bodyOf } from "./wire.ts"

const origin = "http://localhost:5173"

const setup = (limit: { allow?: number; fail?: boolean } = {}) => {
	const db = memoryDb()
	const limiter = fakeSearchLimiter(limit)
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin: origin,
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				fakeRoomNs().layer,
				fakeUserNs().layer,
				fakeSocketLimiter().layer,
				limiter.layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const signIn = async (name: string) => {
		const response = await handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			}),
		)
		const { userId } = (await response.json()) as { userId: UserId }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	const patch = (
		cookie: string | null,
		body: { readonly username?: string | number | null },
		headers: Record<string, string> = { origin },
	) => {
		const all: Record<string, string> = { "content-type": "application/json", ...headers }
		if (cookie !== null) {
			all.cookie = cookie
		}
		return handler(
			new Request("http://localhost/api/me/username", {
				method: "PATCH",
				headers: all,
				body: JSON.stringify(body),
			}),
		)
	}
	const search = (cookie: string | null, username: string) =>
		handler(
			new Request(`http://localhost/api/users/search?username=${encodeURIComponent(username)}`, {
				headers: cookie === null ? {} : { cookie },
			}),
		)
	const request = (cookie: string, method: string, path: string, body?: { userId: UserId }) => {
		const headers: Record<string, string> = { cookie, origin }
		if (body !== undefined) {
			headers["content-type"] = "application/json"
		}
		return handler(
			new Request(`http://localhost${path}`, {
				method,
				headers,
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		)
	}
	const me = async (cookie: string) =>
		(await (
			await handler(new Request("http://localhost/api/me", { headers: { cookie } }))
		).json()) as {
			username: string | null
		}
	return { db, limiter, signIn, patch, search, request, me }
}

describe("PATCH /api/me/username", () => {
	test("stores the name and answers 204, and /api/me shows it", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		expect((await app.me(cookie)).username).toBe("alice")
		const response = await app.patch(cookie, { username: "alice_99" })
		expect(response.status).toBe(204)
		expect((await app.me(cookie)).username).toBe("alice_99")
	})

	test("the player's own name again is fine", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		expect((await app.patch(cookie, { username: "alice" })).status).toBe(204)
	})

	test("a name another player holds is UsernameTaken 409, and nothing changes", async () => {
		const app = setup()
		await app.signIn("budi")
		const { cookie } = await app.signIn("alice")
		const response = await app.patch(cookie, { username: "budi" })
		expect(response.status).toBe(409)
		expect(await response.json()).toEqual(bodyOf(Api.UsernameTaken, new Api.UsernameTaken()))
		expect((await app.me(cookie)).username).toBe("alice")
	})

	test("400 for a name that is not a Username, upper case included", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		for (const username of ["ab", "x".repeat(21), "Alice", "a b c", "a-b-c", "", 5, null]) {
			expect((await app.patch(cookie, { username })).status).toBe(400)
		}
		expect((await app.patch(cookie, {})).status).toBe(400)
		expect((await app.me(cookie)).username).toBe("alice")
	})

	test("403 for another Origin or none, and 401 with no session", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const others: ReadonlyArray<Record<string, string>> = [{ origin: "https://evil.example" }, {}]
		for (const headers of others) {
			const response = await app.patch(cookie, { username: "newname" }, headers)
			expect(response.status).toBe(403)
			expect(await response.json()).toEqual(bodyOf(Api.BadOrigin, new Api.BadOrigin()))
		}
		expect((await app.patch(null, { username: "newname" })).status).toBe(401)
		expect((await app.me(cookie)).username).toBe("alice")
	})

	test("one D1 failure is retried once, and two in a row answer 503", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		app.db.failNext(1)
		// The session lookup takes the first failure, which has its own retry, so the update itself is untouched.
		expect((await app.patch(cookie, { username: "second" })).status).toBe(204)
		app.db.failNext(4)
		expect((await app.patch(cookie, { username: "third" })).status).toBe(503)
	})
})

describe("GET /api/users/search", () => {
	test("finds a player by the exact name, in any case, with their card", async () => {
		const app = setup()
		const budi = await app.signIn("Budi")
		const { cookie } = await app.signIn("alice")
		for (const query of ["budi", "BUDI", "Budi"]) {
			const response = await app.search(cookie, query)
			expect(response.status).toBe(200)
			expect(await response.json()).toEqual({
				userId: budi.userId,
				name: "Budi",
				username: "budi",
				avatarUrl: null,
				relation: "none",
			})
		}
	})

	test("says how the caller stands with the player: none, outgoing, incoming, friends", async () => {
		const app = setup()
		const budi = await app.signIn("budi")
		const alice = await app.signIn("alice")
		const relation = async (cookie: string, name: string) =>
			((await (await app.search(cookie, name)).json()) as { relation: string }).relation
		expect(await relation(alice.cookie, "budi")).toBe("none")
		await app.request(alice.cookie, "POST", "/api/friends/requests", { userId: budi.userId })
		expect(await relation(alice.cookie, "budi")).toBe("outgoing")
		expect(await relation(budi.cookie, "alice")).toBe("incoming")
		await app.request(budi.cookie, "POST", `/api/friends/requests/${alice.userId}/accept`)
		expect(await relation(alice.cookie, "budi")).toBe("friends")
		expect(await relation(budi.cookie, "alice")).toBe("friends")
		await app.request(budi.cookie, "DELETE", `/api/friends/${alice.userId}`)
		expect(await relation(alice.cookie, "budi")).toBe("none")
	})

	test("a name that is only part of another is not found", async () => {
		const app = setup()
		await app.signIn("budi_santoso")
		const { cookie } = await app.signIn("alice")
		for (const query of ["budi", "budi_santos", "budi_santoso2", "%", "budi%"]) {
			expect(await (await app.search(cookie, query)).json()).toBeNull()
		}
	})

	test("never finds the caller", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const response = await app.search(cookie, "alice")
		expect(response.status).toBe(200)
		expect(await response.json()).toBeNull()
	})

	test("never finds a user whose username is NULL", async () => {
		const app = setup()
		const budi = await app.signIn("budi")
		const { cookie } = await app.signIn("alice")
		app.db.sqlite.run("UPDATE users SET username = NULL WHERE id = ?", [budi.userId])
		expect(await (await app.search(cookie, "budi")).json()).toBeNull()
		expect(await (await app.search(cookie, "")).json()).toBeNull()
	})

	test("a query that is not a Username is null, and still counts against the limit", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn("alice")
		expect(await (await app.search(cookie, "no way!")).json()).toBeNull()
		expect(app.limiter.keys).toEqual([userId])
	})

	test("the limit is counted for each user, and over it is RateLimited 429", async () => {
		const app = setup({ allow: 2 })
		const { userId, cookie } = await app.signIn("alice")
		await app.signIn("budi")
		expect((await app.search(cookie, "budi")).status).toBe(200)
		expect((await app.search(cookie, "budi")).status).toBe(200)
		const response = await app.search(cookie, "budi")
		expect(response.status).toBe(429)
		expect(await response.json()).toEqual(bodyOf(Api.RateLimited, new Api.RateLimited()))
		expect(app.limiter.keys).toEqual([userId, userId, userId])
	})

	test("a limiter binding that fails lets the search through", async () => {
		const app = setup({ fail: true })
		const { cookie } = await app.signIn("alice")
		expect((await app.search(cookie, "budi")).status).toBe(200)
	})

	test("401 with no session, before the limiter", async () => {
		const app = setup()
		expect((await app.search(null, "budi")).status).toBe(401)
		expect(app.limiter.keys).toEqual([])
	})

	test("one D1 failure is retried once, and two in a row answer 503", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		app.db.failNext(1)
		expect((await app.search(cookie, "budi")).status).toBe(200)
		app.db.failNext(4)
		expect((await app.search(cookie, "budi")).status).toBe(503)
	})
})
