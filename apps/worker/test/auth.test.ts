import { describe, expect, test } from "bun:test"
import { Api, SessionToken, UserId } from "@damdaman/protocol"
import { Effect, Layer, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { SESSION_MS } from "../src/domain/auth.ts"
import { base32, hashToken, newSessionToken, newUserId } from "../src/domain/ids.ts"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { budi, fakeRoomNs } from "./room-fakes.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { bodyOf } from "./wire.ts"

const setup = (options: {
	devAuth: boolean
	localDev?: boolean
	secure?: boolean
	failFirst?: number
	failRooms?: number
}) => {
	const db = memoryDb({ failFirst: options.failFirst })
	const rooms = fakeRoomNs({ failFirst: options.failRooms })
	const routes = layerRoutes({
		devAuth: options.devAuth,
		localDev: options.localDev ?? true,
		sessionCookieSecure: options.secure ?? false,
		appOrigin: "http://localhost:5173",
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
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
	const post = (body: string) =>
		handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body,
			}),
		)
	return {
		sqlite: db.sqlite,
		rooms,
		post,
		devMatch: (opponent: string, cookie?: string) =>
			handler(
				new Request("http://localhost/api/dev/match", {
					method: "POST",
					headers: cookie
						? { "content-type": "application/json", cookie }
						: { "content-type": "application/json" },
					body: JSON.stringify({ opponent }),
				}),
			),
		signIn: (name: string) => post(JSON.stringify({ name })),
		me: (cookie?: string) =>
			handler(new Request("http://localhost/api/me", cookie ? { headers: { cookie } } : undefined)),
	}
}

// What a browser sends back: `name=value` of the Set-Cookie header.
const profile = async (response: Response) =>
	(await response.json()) as {
		userId: string
		name: string
		avatarUrl: string | null
		provider: string | null
	}

const jar = (response: Response) => response.headers.get("set-cookie")!.split(";")[0]!

describe("dev sign-in", () => {
	test("two players each see their own name", async () => {
		const app = setup({ devAuth: true })
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect(alice.status).toBe(200)
		const aliceJar = jar(alice)
		const budiJar = jar(budi)

		const asAlice = await profile(await app.me(aliceJar))
		const asBudi = await profile(await app.me(budiJar))
		// A dev user has no account row, so no provider.
		expect(asAlice).toMatchObject({ name: "alice", avatarUrl: null, provider: null })
		expect(asBudi).toMatchObject({ name: "budi", avatarUrl: null, provider: null })
		expect(asAlice.userId).not.toBe(asBudi.userId)
		expect(Schema.is(UserId)(asAlice.userId)).toBe(true)
	})

	test("signing in with the same name twice makes two users", async () => {
		const app = setup({ devAuth: true })
		const first = await profile(await app.me(jar(await app.signIn("alice"))))
		const second = await profile(await app.me(jar(await app.signIn("alice"))))
		expect(first.userId).not.toBe(second.userId)
	})

	test("the database keeps the hash of the token, never the token", async () => {
		const app = setup({ devAuth: true })
		const token = jar(await app.signIn("alice")).split("=")[1]!
		const rows = app.sqlite
			.query("SELECT token_hash, expires_at, created_at FROM sessions")
			.all() as Array<{
			token_hash: string
			expires_at: number
			created_at: number
		}>
		expect(rows).toHaveLength(1)
		expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/)
		expect(rows[0]!.token_hash).not.toBe(token)
		expect(rows[0]!.expires_at - rows[0]!.created_at).toBe(SESSION_MS)
		expect(app.sqlite.query("SELECT count(*) AS n FROM accounts").get()).toEqual({ n: 0 })
	})

	test("trims the name and rejects a bad one with 400", async () => {
		const app = setup({ devAuth: true })
		const padded = await app.signIn("  alice  ")
		expect(await padded.json()).toMatchObject({ name: "alice" })
		for (const name of ["", "   ", "x".repeat(33)]) {
			expect((await app.signIn(name)).status).toBe(400)
		}
		expect((await app.post("nope")).status).toBe(400)
	})

	test("a failed session insert leaves no user behind", async () => {
		const app = setup({ devAuth: true })
		app.sqlite.run(
			"CREATE TRIGGER no_sessions BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'no'); END",
		)
		expect((await app.signIn("alice")).status).toBe(503)
		expect(app.sqlite.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 0 })
	})

	test("retries D1 twice, then answers 503", async () => {
		expect((await setup({ devAuth: true, failFirst: 2 }).signIn("alice")).status).toBe(200)
		expect((await setup({ devAuth: true, failFirst: 3 }).signIn("alice")).status).toBe(503)
	})
})

describe("session cookie", () => {
	test("local: `session`, HttpOnly, no Secure", async () => {
		const cookie = (await setup({ devAuth: true, secure: false }).signIn("alice")).headers.get(
			"set-cookie",
		)!
		expect(cookie).toStartWith("session=")
		expect(cookie).toContain("HttpOnly")
		expect(cookie).toContain("SameSite=Lax")
		expect(cookie).toContain("Path=/")
		expect(cookie).toContain(`Max-Age=${SESSION_MS / 1000}`)
		expect(cookie).not.toContain("Secure")
	})

	test("secure: `__Host-session` with Secure", async () => {
		const app = setup({ devAuth: true, secure: true })
		const response = await app.signIn("alice")
		const cookie = response.headers.get("set-cookie")!
		expect(cookie).toStartWith("__Host-session=")
		expect(cookie).toContain("Secure")
		expect(cookie).toContain("Path=/")
		expect(cookie).not.toContain("Domain")
		expect((await app.me(jar(response))).status).toBe(200)
	})
})

describe("GET /api/me", () => {
	test("401 without a cookie, with a wrong token, and with an expired session", async () => {
		const app = setup({ devAuth: true })
		const anonymous = await app.me()
		expect(anonymous.status).toBe(401)
		expect(await anonymous.json()).toEqual(bodyOf(Api.NotSignedIn, new Api.NotSignedIn()))
		expect((await app.me("session=not-a-token")).status).toBe(401)
		expect((await app.me(`session=${"A".repeat(43)}`)).status).toBe(401)

		const cookie = jar(await app.signIn("alice"))
		expect((await app.me(cookie)).status).toBe(200)
		app.sqlite.run("UPDATE sessions SET expires_at = 1")
		expect((await app.me(cookie)).status).toBe(401)
	})
})

describe("the /auth/dev gate", () => {
	test("DEV_AUTH from .env on a deployed stage (not local dev) has no route", async () => {
		const app = setup({ devAuth: true, localDev: false })
		expect((await app.signIn("alice")).status).toBe(404)
		expect(app.sqlite.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 0 })
		expect((await app.me()).status).toBe(401)
	})

	test("POST /api/dev/match has the same gate: no route on a deployed stage or without DEV_AUTH", async () => {
		for (const options of [
			{ devAuth: true, localDev: false },
			{ devAuth: false, localDev: true },
		]) {
			const app = setup(options)
			expect((await app.devMatch(budi)).status).toBe(404)
			expect(app.rooms.inits).toHaveLength(0)
		}
	})

	test("local dev without DEV_AUTH has no route", async () => {
		expect((await setup({ devAuth: false, localDev: true }).signIn("alice")).status).toBe(404)
	})

	test("DEV_AUTH in local dev signs in", async () => {
		expect((await setup({ devAuth: true, localDev: true }).signIn("alice")).status).toBe(200)
	})

	test("DEV_AUTH in local dev opens /api/dev/match", async () => {
		const app = setup({ devAuth: true, localDev: true })
		const alice = jar(await app.signIn("alice"))
		expect((await app.devMatch(budi, alice)).status).toBe(200)
	})
})

describe("ids", () => {
	const run = <A>(effect: Effect.Effect<A, never, SecureRandom.SecureRandom | Digest.Digest>) =>
		Effect.runPromise(
			effect.pipe(
				Effect.provide(Layer.mergeAll(SecureRandom.layerWebCrypto, Digest.layerWebCrypto)),
			),
		)

	test("base32 matches RFC 4648, lowercase and unpadded", () => {
		expect(base32(new TextEncoder().encode("foobar"))).toBe("mzxw6ytboi")
		expect(base32(new Uint8Array(16))).toBe("a".repeat(26))
		expect(base32(new Uint8Array(16).fill(255))).toBe(`${"7".repeat(25)}4`)
	})

	test("a user id and a session token decode with the protocol schemas", async () => {
		const userId = await run(newUserId)
		const token = await run(newSessionToken)
		expect(Schema.is(UserId)(userId)).toBe(true)
		expect(userId).toHaveLength(29)
		expect(Schema.is(SessionToken)(token)).toBe(true)
		expect(await run(newUserId)).not.toBe(userId)
	})

	test("the token hash is SHA-256 in hex", async () => {
		const token = Schema.decodeUnknownSync(SessionToken)("A".repeat(43))
		const expected = new Bun.CryptoHasher("sha256").update(token).digest("hex")
		expect(await run(hashToken(token))).toBe(expected)
	})
})
