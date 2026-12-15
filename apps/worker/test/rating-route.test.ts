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

const setup = () => {
	const db = memoryDb()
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
				fakeSearchLimiter().layer,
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
	const post = (
		cookie: string | null,
		body: { readonly stars?: unknown; readonly feedback?: unknown },
		headers: Record<string, string> = { origin },
	) => {
		const all: Record<string, string> = { "content-type": "application/json", ...headers }
		if (cookie !== null) {
			all.cookie = cookie
		}
		return handler(
			new Request("http://localhost/api/rating", {
				method: "POST",
				headers: all,
				body: JSON.stringify(body),
			}),
		)
	}
	const me = async (cookie: string) =>
		(await (
			await handler(new Request("http://localhost/api/me", { headers: { cookie } }))
		).json()) as { rated: boolean }
	const rows = () =>
		db.sqlite.query("SELECT user_id, stars, feedback, created_at FROM ratings").all()
	return { db, signIn, post, me, rows }
}

describe("POST /api/rating", () => {
	test("204 stores the row, and /api/me says rated only after it", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn("alice")
		expect((await app.me(cookie)).rated).toBe(false)
		const response = await app.post(cookie, { stars: 4, feedback: "  Fun game  " })
		expect(response.status).toBe(204)
		expect(app.rows()).toEqual([
			{ user_id: userId, stars: 4, feedback: "Fun game", created_at: expect.any(Number) },
		])
		expect((await app.me(cookie)).rated).toBe(true)
	})

	test("feedback of only whitespace, or empty, is stored as NULL", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect((await app.post(alice.cookie, { stars: 5, feedback: "  \n\t " })).status).toBe(204)
		expect((await app.post(budi.cookie, { stars: 1, feedback: "" })).status).toBe(204)
		expect(app.rows().map((row) => (row as { feedback: string | null }).feedback)).toEqual([
			null,
			null,
		])
	})

	test("500 characters are kept, and a player's rating does not mark another as rated", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect((await app.post(alice.cookie, { stars: 3, feedback: "é".repeat(500) })).status).toBe(204)
		expect((await app.me(alice.cookie)).rated).toBe(true)
		expect((await app.me(budi.cookie)).rated).toBe(false)
	})

	test("a second send is 409 AlreadyRated and the first row stays", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		expect((await app.post(cookie, { stars: 2, feedback: "first" })).status).toBe(204)
		const before = app.rows()
		const response = await app.post(cookie, { stars: 5, feedback: "second" })
		expect(response.status).toBe(409)
		expect(await response.json()).toEqual(bodyOf(Api.AlreadyRated, new Api.AlreadyRated()))
		expect(app.rows()).toEqual(before)
	})

	test("400 for stars outside 1 to 5 or not whole, feedback over 500, and a missing field", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const bad = [
			{ stars: 0, feedback: "" },
			{ stars: 6, feedback: "" },
			{ stars: 2.5, feedback: "" },
			{ stars: "3", feedback: "" },
			{ stars: 3, feedback: "x".repeat(501) },
			{ stars: 3 },
			{ feedback: "" },
		]
		for (const body of bad) {
			expect((await app.post(cookie, body)).status).toBe(400)
		}
		expect(app.rows()).toEqual([])
		expect((await app.me(cookie)).rated).toBe(false)
	})

	test("403 for another Origin or none, and 401 with no session", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const others: ReadonlyArray<Record<string, string>> = [{ origin: "https://evil.example" }, {}]
		for (const headers of others) {
			const response = await app.post(cookie, { stars: 4, feedback: "" }, headers)
			expect(response.status).toBe(403)
			expect(await response.json()).toEqual(bodyOf(Api.BadOrigin, new Api.BadOrigin()))
		}
		const anonymous = await app.post(null, { stars: 4, feedback: "" })
		expect(anonymous.status).toBe(401)
		expect(await anonymous.json()).toEqual(bodyOf(Api.NotSignedIn, new Api.NotSignedIn()))
		expect(app.rows()).toEqual([])
	})

	test("a write that fails is 503 with nothing stored, and the same send works once D1 is back", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		app.db.sqlite.run(
			"CREATE TRIGGER down BEFORE INSERT ON ratings BEGIN SELECT RAISE(ABORT, 'D1 is down'); END",
		)
		const response = await app.post(cookie, { stars: 4, feedback: "" })
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.D1Failed, new Api.D1Failed()))
		expect(app.rows()).toEqual([])
		app.db.sqlite.run("DROP TRIGGER down")
		expect((await app.post(cookie, { stars: 4, feedback: "" })).status).toBe(204)
	})
})
