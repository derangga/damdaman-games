import { describe, expect, test } from "bun:test"
import { Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeRoomNs, roomId } from "./room-fakes.ts"

const origin = "http://localhost:5173"

const setup = (appOrigin = `${origin},https://damdaman.example`, failFirst = 0) => {
	const db = memoryDb()
	const rooms = fakeRoomNs({ failFirst })
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin,
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(db.layer, rooms.layer, SecureRandom.layerWebCrypto, Digest.layerWebCrypto),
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
	return { rooms, signIn, upgrade }
}

describe("GET /ws/room", () => {
	test("403 for another origin and for no origin, before the session is looked at", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		expect(
			(await app.upgrade(`?id=${roomId}`, { origin: "https://evil.example", cookie })).status,
		).toBe(403)
		expect((await app.upgrade(`?id=${roomId}`, { cookie })).status).toBe(403)
		expect((await app.upgrade(`?id=${roomId}`, { origin: "https://evil.example" })).status).toBe(
			403,
		)
		expect(app.rooms.calls).toHaveLength(0)
	})

	test("APP_ORIGIN is a comma-separated list", async () => {
		const app = setup(" https://a.example , https://damdaman.example")
		const { cookie } = await app.signIn()
		const headers = { origin: "https://damdaman.example", cookie }
		expect((await app.upgrade(`?id=${roomId}`, headers)).status).toBe(200)
		expect((await app.upgrade(`?id=${roomId}`, { ...headers, origin })).status).toBe(403)
	})

	test("401 with no cookie, a malformed token, and an unknown token", async () => {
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
