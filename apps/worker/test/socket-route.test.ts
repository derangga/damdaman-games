import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { layerRoutes } from "../src/http/routes.ts"
import { Db } from "../src/services/db.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs, roomId } from "./room-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"

const origin = "http://localhost:5173"

const setup = (
	appOrigin = `${origin},https://damdaman.example`,
	failFirst = 0,
	limiter = fakeSocketLimiter(),
) => {
	const db = memoryDb()
	const rooms = fakeRoomNs({ failFirst })
	const users = fakeUserNs({ failFirst })
	// Counts every D1 call, so a test can say a request never reached the session lookup.
	const d1 = { calls: 0 }
	const countedDb = Layer.effect(
		Db,
		Effect.gen(function* () {
			const inner = yield* Db
			return {
				query: (sql, params) => Effect.suspend(() => ((d1.calls += 1), inner.query(sql, params))),
				batch: (statements) => Effect.suspend(() => ((d1.calls += 1), inner.batch(statements))),
			}
		}),
	).pipe(Layer.provide(db.layer))
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin,
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				countedDb,
				rooms.layer,
				users.layer,
				limiter.layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const signIn = async () => {
		const response = await handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "alice" }),
			}),
		)
		const { userId } = (await response.json()) as { userId: string }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	const upgrade = (query: string, headers: Record<string, string>) =>
		handler(new Request(`http://localhost/ws/room${query}`, { headers }))
	const lobby = (headers: Record<string, string>) =>
		handler(new Request("http://localhost/ws/lobby", { headers }))
	return { rooms, users, d1, signIn, upgrade, lobby }
}

/** workerd's `WebSocketPair`, which Bun lacks: `server` records `accept` and the close. */
const stubPair = () => {
	const server = { accepted: false, closed: null as { code: number; reason: string } | null }
	Object.assign(globalThis, {
		// workerd's pair destructures as [client, server].
		// oxlint-disable-next-line eslint/object-shorthand -- `new` needs a function, and a method is not constructable
		WebSocketPair: function () {
			return [
				{},
				{
					accept: () => {
						server.accepted = true
					},
					close: (code: number, reason: string) => {
						server.closed = { code, reason }
					},
				},
			]
		},
	})
	return server
}

describe("rate limit on upgrades", () => {
	test("over the limit, both sockets get a 101 that closes at once with 4029, and nothing is forwarded", async () => {
		const limiter = fakeSocketLimiter({ allow: 0 })
		const app = setup(undefined, 0, limiter)
		const { userId, cookie } = await app.signIn()
		for (const open of [
			() => app.upgrade(`?id=${roomId}`, { origin, cookie }),
			() => app.lobby({ origin, cookie }),
		]) {
			const server = stubPair()
			expect((await open()).status).toBe(101)
			expect(server).toEqual({
				accepted: true,
				closed: { code: 4029, reason: "too many connections" },
			})
		}
		expect(limiter.keys).toEqual([userId, userId])
		expect(app.rooms.calls).toHaveLength(0)
		expect(app.users.calls).toHaveLength(0)
	})

	test("a refused origin or session is not counted", async () => {
		const limiter = fakeSocketLimiter()
		const app = setup(undefined, 0, limiter)
		const { cookie } = await app.signIn()
		await app.lobby({ origin: "https://evil.example", cookie })
		await app.lobby({ origin })
		expect(limiter.keys).toEqual([])
	})

	test("a limiter that fails lets the upgrade through", async () => {
		const app = setup(undefined, 0, fakeSocketLimiter({ fail: true }))
		const { cookie } = await app.signIn()
		expect((await app.lobby({ origin, cookie })).status).toBe(200)
	})
})

describe("GET /ws/room", () => {
	test("403 for another origin and for no origin, before the session or the Room is touched", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		const signedIn = app.d1.calls
		expect(
			(await app.upgrade(`?id=${roomId}`, { origin: "https://evil.example", cookie })).status,
		).toBe(403)
		expect((await app.upgrade(`?id=${roomId}`, { cookie })).status).toBe(403)
		expect((await app.upgrade(`?id=${roomId}`, { origin: "https://evil.example" })).status).toBe(
			403,
		)
		expect(app.d1.calls).toBe(signedIn)
		expect(app.rooms.calls).toHaveLength(0)
	})

	test("APP_ORIGIN is a comma-separated list", async () => {
		const app = setup(" https://a.example , https://damdaman.example")
		const { cookie } = await app.signIn()
		const headers = { origin: "https://damdaman.example", cookie }
		expect((await app.upgrade(`?id=${roomId}`, headers)).status).toBe(200)
		expect((await app.upgrade(`?id=${roomId}`, { ...headers, origin })).status).toBe(403)
	})

	test("401 with no cookie, a malformed token, and an unknown token, and the Room is never called", async () => {
		const app = setup()
		expect((await app.upgrade(`?id=${roomId}`, { origin })).status).toBe(401)
		expect((await app.upgrade(`?id=${roomId}`, { origin, cookie: "session=nope" })).status).toBe(
			401,
		)
		expect(
			(await app.upgrade(`?id=${roomId}`, { origin, cookie: `session=${"A".repeat(43)}` })).status,
		).toBe(401)
		expect(app.rooms.calls).toHaveLength(0)
	})

	test("400 for a missing or malformed room id", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		for (const query of ["", "?id=", "?id=rm_short", "?id=us_aaaaaaaaaaaaaaaaaaaaaaaaaa"]) {
			expect((await app.upgrade(query, { origin, cookie })).status).toBe(400)
		}
		expect(app.rooms.calls).toHaveLength(0)
	})

	test("forwards to the Room with the session's user id, replacing one the client sent", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		const response = await app.upgrade(`?id=${roomId}`, {
			origin,
			cookie,
			"x-user-id": "us_cccccccccccccccccccccccccc",
		})
		expect(response.status).toBe(200)
		expect(app.rooms.calls).toEqual([{ roomId, userId }])
	})

	test("forwards no cookie and keeps the headers the upgrade needs", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		const upgradeHeaders = {
			upgrade: "websocket",
			connection: "Upgrade",
			"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
			"sec-websocket-version": "13",
		}
		await app.upgrade(`?id=${roomId}`, { origin, cookie, ...upgradeHeaders })
		const [forwarded] = app.rooms.headers
		expect(forwarded).toBeDefined()
		expect(Object.keys(forwarded!)).not.toContain("cookie")
		expect(JSON.stringify(forwarded)).not.toContain(cookie.split("=")[1]!)
		expect(forwarded).toMatchObject(upgradeHeaders)
	})

	test("retries a failed call to the Room twice, then answers 502", async () => {
		const flaky = setup(undefined, 2)
		const { userId, cookie } = await flaky.signIn()
		const ok = await flaky.upgrade(`?id=${roomId}`, { origin, cookie })
		expect(ok.status).toBe(200)
		expect(flaky.rooms.calls).toEqual([1, 2, 3].map(() => ({ roomId, userId })))

		const down = setup(undefined, 3)
		const session = await down.signIn()
		const response = await down.upgrade(`?id=${roomId}`, { origin, cookie: session.cookie })
		expect(response.status).toBe(502)
		expect(await response.json()).toEqual({ error: "RoomUnavailable" })
		expect(down.rooms.calls).toHaveLength(3)
	})
})

describe("GET /ws/lobby", () => {
	test("403 for another origin and for no origin, before the session or the User is touched", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		const signedIn = app.d1.calls
		expect((await app.lobby({ origin: "https://evil.example", cookie })).status).toBe(403)
		expect((await app.lobby({ cookie })).status).toBe(403)
		expect((await app.lobby({ origin: "https://evil.example" })).status).toBe(403)
		expect(app.d1.calls).toBe(signedIn)
		expect(app.users.calls).toHaveLength(0)
	})

	test("401 with no cookie, a malformed token, and an unknown token, and the User is never called", async () => {
		const app = setup()
		expect((await app.lobby({ origin })).status).toBe(401)
		expect((await app.lobby({ origin, cookie: "session=nope" })).status).toBe(401)
		expect((await app.lobby({ origin, cookie: `session=${"A".repeat(43)}` })).status).toBe(401)
		expect(app.users.calls).toHaveLength(0)
	})

	test("forwards to the session's User, replacing an x-user-id the client sent", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		const response = await app.lobby({
			origin,
			cookie,
			"x-user-id": "us_cccccccccccccccccccccccccc",
		})
		expect(response.status).toBe(200)
		expect(app.users.calls).toEqual([{ method: "fetch", userId, args: [] }])
		expect(app.users.headers[0]!["x-user-id"]).toBe(userId)
		expect(app.rooms.calls).toHaveLength(0)
	})

	test("forwards no cookie and keeps the headers the upgrade needs", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		const upgradeHeaders = {
			upgrade: "websocket",
			connection: "Upgrade",
			"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
			"sec-websocket-version": "13",
		}
		await app.lobby({ origin, cookie, ...upgradeHeaders })
		const [forwarded] = app.users.headers
		expect(forwarded).toBeDefined()
		expect(Object.keys(forwarded!)).not.toContain("cookie")
		expect(JSON.stringify(forwarded)).not.toContain(cookie.split("=")[1]!)
		expect(forwarded).toMatchObject(upgradeHeaders)
	})

	test("retries a failed call to the User twice, then answers 502", async () => {
		const flaky = setup(undefined, 2)
		const { cookie } = await flaky.signIn()
		expect((await flaky.lobby({ origin, cookie })).status).toBe(200)
		expect(flaky.users.calls).toHaveLength(3)

		const down = setup(undefined, 3)
		const session = await down.signIn()
		const response = await down.lobby({ origin, cookie: session.cookie })
		expect(response.status).toBe(502)
		expect(await response.json()).toEqual({ error: "UserUnavailable" })
		expect(down.users.calls).toHaveLength(3)
	})
})
