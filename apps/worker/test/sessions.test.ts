import { describe, expect, test } from "bun:test"
import { Api, UserId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { Db } from "../src/services/db.ts"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import {
	SESSION_EXTEND_BELOW_MS,
	SESSION_MS,
	createSession,
	deleteExpiredSessions,
} from "../src/domain/auth.ts"
import { hashToken } from "../src/domain/ids.ts"
import { sessionCookie } from "../src/http/auth.ts"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeRoomNs, roomId } from "./room-fakes.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { bodyOf } from "./wire.ts"

const DAY = 24 * 60 * 60 * 1000
const origin = "http://localhost:5173"

/** `Db` that runs `between` once, right after the session lookup, like a request that lands in the gap. */
const withGap = (db: ReturnType<typeof memoryDb>, between: () => void) =>
	Layer.effect(
		Db,
		Effect.gen(function* () {
			const inner = yield* Db
			return {
				...inner,
				query: (sql: string, params?: ReadonlyArray<string | number | null>) =>
					inner
						.query(sql, params)
						.pipe(
							Effect.tap(() =>
								sql.startsWith("SELECT user_id") ? Effect.sync(between) : Effect.void,
							),
						),
			}
		}).pipe(Effect.provide(db.layer)),
	)

const setup = (secure = false, gap?: (db: ReturnType<typeof memoryDb>) => () => void) => {
	const db = memoryDb()
	const rooms = fakeRoomNs()
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: secure,
		appOrigin: origin,
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				gap ? withGap(db, gap(db)) : db.layer,
				rooms.layer,
				fakeUserNs().layer,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const send = (path: string, method: string, headers: Record<string, string> = {}) =>
		handler(new Request(`http://localhost${path}`, { method, headers }))
	const app = {
		db,
		rooms,
		signInRaw: () =>
			handler(
				new Request("http://localhost/auth/dev", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name: "alice" }),
				}),
			).then((response) => response.headers.get("set-cookie")!),
		signIn: () => app.signInRaw().then((header) => header.split(";")[0]!),
		me: (cookie?: string) => send("/api/me", "GET", cookie ? { cookie } : {}),
		logout: (cookie?: string) => send("/auth/logout", "POST", cookie ? { cookie } : {}),
		upgrade: (cookie: string) => send(`/ws/room?id=${roomId}`, "GET", { origin, cookie }),
		// Moves the session's expiry so that `left` ms remain.
		expireIn: (left: number) =>
			db.sqlite.run("UPDATE sessions SET expires_at = ?", [Date.now() + left]),
		expiry: () =>
			(db.sqlite.query("SELECT expires_at FROM sessions").get() as { expires_at: number })
				.expires_at,
	}
	return app
}

const sessionCount = (app: ReturnType<typeof setup>) =>
	(app.db.sqlite.query("SELECT count(*) AS n FROM sessions").get() as { n: number }).n

describe("expiry is checked on lookup", () => {
	test("an expired row that no cron has deleted fails with NotSignedIn", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.expireIn(-1000)
		expect(sessionCount(app)).toBe(1)
		expect((await app.me(cookie)).status).toBe(401)
		expect((await app.upgrade(cookie)).status).toBe(401)
		expect(sessionCount(app)).toBe(1)
	})
})

describe("extending a session", () => {
	test("fewer than 7 days left: the row moves to 30 days and /api/me sets the same token again", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.expireIn(SESSION_EXTEND_BELOW_MS - DAY)
		const before = Date.now()
		const response = await app.me(cookie)
		expect(response.status).toBe(200)
		expect(app.expiry()).toBeGreaterThanOrEqual(before + SESSION_MS)
		expect(app.expiry()).toBeLessThanOrEqual(Date.now() + SESSION_MS)
		const set = response.headers.get("set-cookie")!
		expect(set).toStartWith(`${cookie};`)
		expect(set).toContain(`Max-Age=${SESSION_MS / 1000}`)
	})

	test("7 days or more left: nothing changes and no cookie is set", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.expireIn(SESSION_EXTEND_BELOW_MS + DAY)
		const expiry = app.expiry()
		const response = await app.me(cookie)
		expect(response.status).toBe(200)
		expect(app.expiry()).toBe(expiry)
		expect(response.headers.get("set-cookie")).toBeNull()
	})

	test("a session that sign-out deletes between the lookup and the extension gets no cookie back", async () => {
		const app = setup(false, (db) => () => db.sqlite.run("DELETE FROM sessions"))
		const cookie = await app.signIn()
		app.expireIn(DAY)
		const response = await app.me(cookie)
		expect(response.status).toBe(200)
		expect(response.headers.get("set-cookie")).toBeNull()
		expect(sessionCount(app)).toBe(0)
	})

	test("a session that expires between the lookup and the extension is not revived", async () => {
		const app = setup(false, (db) => () => db.sqlite.run("UPDATE sessions SET expires_at = 1"))
		const cookie = await app.signIn()
		app.expireIn(DAY)
		const response = await app.me(cookie)
		expect(response.headers.get("set-cookie")).toBeNull()
		expect(app.expiry()).toBe(1)
	})

	test("the room socket upgrade extends the row too", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.expireIn(DAY)
		expect((await app.upgrade(cookie)).status).toBe(200)
		expect(app.expiry()).toBeGreaterThan(Date.now() + SESSION_MS - DAY)
	})

	test("a failed extension keeps the player signed in and leaves the row alone", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.expireIn(DAY)
		const expiry = app.expiry()
		app.db.sqlite.run(
			"CREATE TRIGGER no_extend BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'no'); END",
		)
		const response = await app.me(cookie)
		expect(response.status).toBe(200)
		expect(response.headers.get("set-cookie")).toBeNull()
		expect(app.expiry()).toBe(expiry)
		// The next request tries again.
		app.db.sqlite.run("DROP TRIGGER no_extend")
		expect((await app.me(cookie)).headers.get("set-cookie")).not.toBeNull()
		expect(app.expiry()).toBeGreaterThan(Date.now() + SESSION_MS - DAY)
	})
})

describe("the session lookup of a Session route", () => {
	test("retries D1 once, then answers 503 with the D1Failed body", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.db.failNext(1)
		expect((await app.me(cookie)).status).toBe(200)
		app.db.failNext(2)
		const response = await app.me(cookie)
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.D1Failed, new Api.D1Failed()))
	})
})

describe("POST /auth/logout", () => {
	test("deletes the row, expires the cookie, and the old cookie opens nothing", async () => {
		const app = setup()
		const cookie = await app.signIn()
		expect((await app.upgrade(cookie)).status).toBe(200)
		const response = await app.logout(cookie)
		expect(response.status).toBe(204)
		const set = response.headers.get("set-cookie")!
		expect(set).toStartWith("session=;")
		expect(set).toContain("Max-Age=0")
		expect(set).toContain("Path=/")
		expect(set).toContain("HttpOnly")
		expect(sessionCount(app)).toBe(0)
		expect((await app.upgrade(cookie)).status).toBe(401)
		expect((await app.me(cookie)).status).toBe(401)
	})

	test("signs out only this session", async () => {
		const app = setup()
		const first = await app.signIn()
		const second = await app.signIn()
		await app.logout(first)
		expect(sessionCount(app)).toBe(1)
		expect((await app.me(second)).status).toBe(200)
	})

	test("with no cookie, a bad token, or a second time: still 204 with the cookie cleared", async () => {
		const app = setup()
		const cookie = await app.signIn()
		for (const header of [undefined, "session=not-a-token", cookie, cookie]) {
			const response = await app.logout(header)
			expect(response.status).toBe(204)
			expect(response.headers.get("set-cookie")).toContain("Max-Age=0")
		}
	})

	test("retries D1 once, then answers 503 and keeps the cookie", async () => {
		const app = setup()
		const cookie = await app.signIn()
		app.db.failNext(1)
		expect((await app.logout(cookie)).status).toBe(204)
		expect(sessionCount(app)).toBe(0)

		const down = setup()
		const other = await down.signIn()
		down.db.failNext(2)
		const response = await down.logout(other)
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.D1Failed, new Api.D1Failed()))
		expect(response.headers.get("set-cookie")).toBeNull()
		expect(sessionCount(down)).toBe(1)
	})

	test("on a deployed stage the cleared cookie is `__Host-session` with Secure", async () => {
		const app = setup(true)
		const set = (await app.logout()).headers.get("set-cookie")!
		expect(set).toStartWith("__Host-session=;")
		expect(set).toContain("Secure")
		expect(set).toContain("Max-Age=0")
	})
})

describe("delete expired sessions", () => {
	test("removes expired rows and keeps live ones", async () => {
		const db = memoryDb()
		const provide = Layer.mergeAll(db.layer, SecureRandom.layerWebCrypto, Digest.layerWebCrypto)
		const userId = Schema.decodeUnknownSync(UserId)("us_aaaaaaaaaaaaaaaaaaaaaaaaaa")
		db.sqlite.run("INSERT INTO users (id, display_name, created_at) VALUES (?, 'a', 0)", [userId])
		const live = await Effect.runPromise(
			Effect.gen(function* () {
				const token = yield* createSession(userId)
				yield* createSession(userId)
				return yield* hashToken(token)
			}).pipe(Effect.provide(provide)),
		)
		db.sqlite.run("UPDATE sessions SET expires_at = ? WHERE token_hash != ?", [
			Date.now() - 1,
			live,
		])
		await Effect.runPromise(deleteExpiredSessions().pipe(Effect.provide(db.layer)))
		expect(db.sqlite.query("SELECT token_hash FROM sessions").all()).toEqual([{ token_hash: live }])
	})
})

describe("session cookie names", () => {
	test("deployed: `__Host-session` with Secure, HttpOnly, SameSite=Lax, Path=/, no Domain", async () => {
		expect(sessionCookie(true).name).toBe("__Host-session")
		const set = await setup(true).signInRaw()
		expect(set).toStartWith("__Host-session=")
		for (const attribute of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"]) {
			expect(set).toContain(attribute)
		}
		expect(set).not.toContain("Domain")
	})

	test("local: `session` without Secure", async () => {
		expect(sessionCookie(false).name).toBe("session")
		const set = await setup(false).signInRaw()
		expect(set).toStartWith("session=")
		expect(set).not.toContain("Secure")
	})

	test("Max-Age is 30 days in seconds, not milliseconds", async () => {
		for (const secure of [true, false]) {
			expect(await setup(secure).signInRaw()).toContain("Max-Age=2592000;")
		}
	})
})
