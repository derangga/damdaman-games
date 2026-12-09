import { describe, expect, test } from "bun:test"
import { Effect, Fiber, Layer, Match, Option, Redacted, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as HttpRouter from "effect/http/HttpRouter"
import * as TestClock from "effect/testing/TestClock"
import { OAuthConfig, SignInError, exchangeCode, requestJson } from "../src/domain/oauth.ts"
import type { OAuthClients } from "../src/domain/oauth.ts"
import { layerOAuthRoutes, layerRoutes } from "../src/http/routes.ts"
import { oauthClients } from "../src/config.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeRateLimiter, fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { github } from "../src/oauth/github.ts"

const ORIGIN = "http://localhost:5173"
const clients: OAuthClients = {
	github: {
		clientId: "gh-client",
		clientSecret: Redacted.make("gh-secret"),
		redirectUri: `${ORIGIN}/auth/github/callback`,
	},
}

const TOKEN_URL = "https://github.com/login/oauth/access_token"
const USER_URL = "https://api.github.com/user"
const EMAILS_URL = "https://api.github.com/user/emails"
const ACCESS_TOKEN = "gho_secret_access_token"

type Json =
	| string
	| number
	| boolean
	| null
	| ReadonlyArray<Json>
	| { readonly [key: string]: Json }

/** What a URL answers. `next` is what it answers after this one, so a provider can fail and then recover. */
type Answer = { status?: number; body: Json; down?: boolean; next?: Answer }

const ok = (body: Json): Answer => ({ body })
const down: Answer = { body: null, down: true }

const octocat = {
	id: 583_231,
	login: "octocat",
	name: "The Octocat",
	avatar_url: "https://a/o.png",
}
const verifiedEmails = [
	{ email: "secondary@example.com", primary: false, verified: true },
	{ email: "octocat@example.com", primary: true, verified: true },
]

const happy = (): Record<string, Answer> => ({
	[TOKEN_URL]: ok({ access_token: ACCESS_TOKEN, token_type: "bearer", scope: "read:user" }),
	[USER_URL]: ok(octocat),
	[EMAILS_URL]: ok(verifiedEmails),
})

/** A fake `HttpClient` that answers by URL and keeps every request it saw. */
const fakeHttp = (answers: Record<string, Answer>) => {
	const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = []
	const client = HttpClient.make((request) =>
		Effect.gen(function* () {
			const url = request.url
			const body = Match.value(request.body).pipe(
				Match.tag("Uint8Array", (raw) => new TextDecoder().decode(raw.body)),
				Match.orElse(() => ""),
			)
			requests.push({ url, headers: { ...request.headers }, body })
			const answer = answers[url]
			if (answer?.next !== undefined) {
				answers[url] = answer.next
			}
			if (answer === undefined || answer.down === true) {
				return yield* new HttpClientError.HttpClientError({
					reason: new HttpClientError.TransportError({ request }),
				})
			}
			return HttpClientResponse.fromWeb(
				request,
				new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 }),
			)
		}),
	)
	return { requests, layer: Layer.succeed(HttpClient.HttpClient, client) }
}

const setup = (
	options: {
		answers?: Record<string, Answer>
		oauth?: OAuthClients
		failFirst?: number
		secure?: boolean
	} = {},
) => {
	const db = memoryDb({ failFirst: options.failFirst })
	const http = fakeHttp(options.answers ?? happy())
	const secure = options.secure ?? false
	const routes = Layer.mergeAll(
		layerRoutes({
			devAuth: true,
			localDev: true,
			sessionCookieSecure: secure,
			appOrigin: ORIGIN,
		}),
		layerOAuthRoutes({ sessionCookieSecure: secure, oauth: options.oauth ?? clients }),
	).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				fakeRoomNs().layer,
				fakeUserNs().layer,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				Layer.succeed(OAuthConfig, options.oauth ?? clients),
				http.layer,
				fakeRateLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const get = (path: string, cookie?: string) =>
		handler(new Request(`http://localhost${path}`, cookie ? { headers: { cookie } } : undefined))
	const stateCookieName = secure ? "__Host-oauth_state" : "oauth_state"
	return {
		sqlite: db.sqlite,
		http,
		get,
		/** What a browser does: visit `/start`, remember the cookie, and come back with `code` and the state. */
		signIn: async (callbackQuery: (state: string) => string = (s) => `code=abc&state=${s}`) => {
			const started = await get("/auth/github/start")
			const jar = started.headers.getSetCookie().map((c) => c.split(";")[0]!)
			const state = new URL(started.headers.get("location")!).searchParams.get("state")!
			return get(`/auth/github/callback?${callbackQuery(state)}`, jar.join("; "))
		},
		callbackWith: (query: string, cookie?: string) => get(`/auth/github/callback?${query}`, cookie),
		/** The dev sign-in: a player who has a session before GitHub. */
		devSignIn: (name: string) =>
			handler(
				new Request("http://localhost/auth/dev", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name }),
				}),
			),
		stateCookieName,
	}
}

const jar = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0]!)
		.join("; ")

const sessionJar = (response: Response) =>
	response.headers
		.getSetCookie()
		.find((c) => c.startsWith("session="))!
		.split(";")[0]!

const landed = (response: Response, error: string) => {
	expect(response.status).toBe(302)
	expect(response.headers.get("location")).toBe(`/?signin_error=${error}`)
	// The state cookie is single use, so every escape clears it.
	const cleared = response.headers.getSetCookie().find((c) => c.startsWith("oauth_state="))!
	expect(cleared).toStartWith("oauth_state=;")
	expect(response.headers.getSetCookie().some((c) => c.startsWith("session="))).toBe(false)
}

const count = (sqlite: ReturnType<typeof setup>["sqlite"], table: string) =>
	(sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

describe("GET /auth/github/start", () => {
	test("sets a Lax state cookie and redirects to GitHub with PKCE", async () => {
		const app = setup()
		const response = await app.get("/auth/github/start")
		expect(response.status).toBe(302)

		const cookie = response.headers.getSetCookie().find((c) => c.startsWith("oauth_state="))!
		expect(cookie).toContain("HttpOnly")
		expect(cookie).toContain("SameSite=Lax")
		expect(cookie).toContain("Path=/")
		expect(cookie).toContain("Max-Age=600")
		expect(cookie).not.toContain("Secure")

		const saved = JSON.parse(decodeURIComponent(cookie.split(";")[0]!.split("=")[1]!)) as {
			provider: string
			state: string
			verifier: string
		}
		const location = new URL(response.headers.get("location")!)
		expect(`${location.origin}${location.pathname}`).toBe(
			"https://github.com/login/oauth/authorize",
		)
		expect(Object.fromEntries(location.searchParams)).toEqual({
			client_id: "gh-client",
			redirect_uri: `${ORIGIN}/auth/github/callback`,
			response_type: "code",
			scope: "read:user user:email",
			state: saved.state,
			code_challenge: new Bun.CryptoHasher("sha256").update(saved.verifier).digest("base64url"),
			code_challenge_method: "S256",
		})
		expect(saved.provider).toBe("github")
		expect(saved.verifier).toHaveLength(43)
	})

	test("deployed: `__Host-oauth_state` with Secure", async () => {
		const response = await setup({ secure: true }).get("/auth/github/start")
		const cookie = response.headers.get("set-cookie")!
		expect(cookie).toStartWith("__Host-oauth_state=")
		expect(cookie).toContain("Secure")
		expect(cookie).toContain("SameSite=Lax")
	})

	test("every start has its own state and verifier", async () => {
		const app = setup()
		const first = await app.get("/auth/github/start")
		const second = await app.get("/auth/github/start")
		expect(first.headers.get("set-cookie")).not.toBe(second.headers.get("set-cookie"))
	})
})

describe("GET /auth/github/callback", () => {
	test("a new player: user, account and session rows, a session cookie, then /lobby", async () => {
		const app = setup()
		const response = await app.signIn()
		expect(response.status).toBe(302)
		expect(response.headers.get("location")).toBe("/lobby")

		const cookies = response.headers.getSetCookie()
		const session = cookies.find((c) => c.startsWith("session="))!
		expect(session).toContain("HttpOnly")
		expect(session).toContain("SameSite=Lax")
		expect(cookies.find((c) => c.startsWith("oauth_state="))).toStartWith("oauth_state=;")

		expect(count(app.sqlite, "users")).toBe(1)
		expect(app.sqlite.query("SELECT display_name, avatar_url FROM users").get()).toEqual({
			display_name: "The Octocat",
			avatar_url: "https://a/o.png",
		})
		expect(
			app.sqlite.query("SELECT provider, provider_user_id, email FROM accounts").get(),
		).toEqual({ provider: "github", provider_user_id: "583231", email: "octocat@example.com" })
		expect(count(app.sqlite, "sessions")).toBe(1)

		const me = (await (await app.get("/api/me", sessionJar(response))).json()) as {
			userId: string
			name: string
			provider: string
		}
		expect(me.name).toBe("The Octocat")
		expect(me.provider).toBe("github")
		expect(
			(app.sqlite.query("SELECT user_id FROM accounts").get() as { user_id: string }).user_id,
		).toBe(me.userId)
	})

	test("sends the client secret, the verifier and the redirect to GitHub, and the token to its API", async () => {
		const app = setup()
		const started = await app.get("/auth/github/start")
		const saved = JSON.parse(
			decodeURIComponent(started.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!),
		) as { state: string; verifier: string }
		await app.callbackWith(`code=abc&state=${saved.state}`, jar(started))

		const [exchange, user, emails] = app.http.requests
		expect(exchange!.url).toBe(TOKEN_URL)
		expect(exchange!.headers["accept"]).toBe("application/json")
		const form = new URLSearchParams(exchange!.body)
		expect(Object.fromEntries(form)).toEqual({
			grant_type: "authorization_code",
			client_id: "gh-client",
			client_secret: "gh-secret",
			code: "abc",
			code_verifier: saved.verifier,
			redirect_uri: `${ORIGIN}/auth/github/callback`,
		})
		for (const request of [user!, emails!]) {
			expect(request.headers["authorization"]).toBe(`Bearer ${ACCESS_TOKEN}`)
			expect(request.headers["user-agent"]).toBe("damdaman-games")
		}
		expect([user!.url, emails!.url]).toEqual([USER_URL, EMAILS_URL])
	})

	test("stores the hash of the session token and never the provider's access token", async () => {
		const app = setup()
		const response = await app.signIn()
		const token = sessionJar(response).split("=")[1]!
		const dump = JSON.stringify(
			["users", "accounts", "sessions"].map((t) => app.sqlite.query(`SELECT * FROM ${t}`).all()),
		)
		expect(dump).not.toContain(ACCESS_TOKEN)
		expect(dump).not.toContain(token)
		expect(dump).not.toContain("gh-secret")
		expect(
			(app.sqlite.query("SELECT token_hash FROM sessions").get() as { token_hash: string })
				.token_hash,
		).toBe(new Bun.CryptoHasher("sha256").update(token).digest("hex"))
	})

	test("a returning player is the same user, with a new session", async () => {
		const app = setup()
		const first = await app.signIn()
		const second = await app.signIn()
		expect(second.headers.get("location")).toBe("/lobby")
		expect(count(app.sqlite, "users")).toBe(1)
		expect(count(app.sqlite, "accounts")).toBe(1)
		expect(count(app.sqlite, "sessions")).toBe(2)
		const who = async (response: Response) =>
			((await (await app.get("/api/me", sessionJar(response))).json()) as { userId: string }).userId
		expect(await who(second)).toBe(await who(first))
	})

	test("another GitHub id with the same email is another user", async () => {
		const answers = happy()
		const app = setup({ answers })
		await app.signIn()
		answers[USER_URL] = ok({ ...octocat, id: 1 })
		await app.signIn()
		expect(count(app.sqlite, "users")).toBe(2)
		expect(count(app.sqlite, "accounts")).toBe(2)
	})

	test("a signed-in player links GitHub to their own user", async () => {
		const app = setup()
		const signedIn = sessionJar(await app.devSignIn("alice"))
		const before = (app.sqlite.query("SELECT id FROM users").get() as { id: string }).id

		const started = await app.get("/auth/github/start")
		const state = new URL(started.headers.get("location")!).searchParams.get("state")!
		const response = await app.callbackWith(
			`code=abc&state=${state}`,
			`${jar(started)}; ${signedIn}`,
		)
		expect(response.headers.get("location")).toBe("/lobby")
		expect(count(app.sqlite, "users")).toBe(1)
		expect(app.sqlite.query("SELECT user_id FROM accounts").get()).toEqual({ user_id: before })

		// The next sign-in with GitHub alone is that same user.
		const again = await app.signIn()
		const me = (await (await app.get("/api/me", sessionJar(again))).json()) as { userId: string }
		expect(me.userId).toBe(before)
	})

	describe("the username", () => {
		const usernames = (app: ReturnType<typeof setup>) =>
			(
				app.sqlite.query("SELECT username FROM users ORDER BY created_at, rowid").all() as Array<{
					username: string | null
				}>
			).map((row) => row.username)

		test("a new player gets the email's local part, and /api/me says so", async () => {
			const app = setup()
			const response = await app.signIn()
			expect(usernames(app)).toEqual(["octocat"])
			const me = (await (await app.get("/api/me", sessionJar(response))).json()) as {
				username: string
			}
			expect(me.username).toBe("octocat")
		})

		test("two players with the same local part get octocat and octocat2", async () => {
			const answers = happy()
			const app = setup({ answers })
			await app.signIn()
			answers[USER_URL] = ok({ ...octocat, id: 1 })
			await app.signIn()
			expect(usernames(app)).toEqual(["octocat", "octocat2"])
			expect(count(app.sqlite, "accounts")).toBe(2)
		})

		test("a returning player who has none gets one, with the same suffix retry", async () => {
			const answers = happy()
			const app = setup({ answers })
			await app.signIn()
			answers[USER_URL] = ok({ ...octocat, id: 1 })
			await app.signIn()
			// Both lose their names, then the second comes back first and takes the base.
			app.sqlite.run("UPDATE users SET username = NULL")
			await app.signIn()
			answers[USER_URL] = ok(octocat)
			await app.signIn()
			expect(usernames(app)).toEqual(["octocat2", "octocat"])
		})

		test("a returning player who has a name keeps it", async () => {
			const app = setup()
			await app.signIn()
			app.sqlite.run("UPDATE users SET username = 'chosen_one'")
			await app.signIn()
			expect(usernames(app)).toEqual(["chosen_one"])
		})

		test("linking a provider never makes a username", async () => {
			const app = setup()
			const signedIn = sessionJar(await app.devSignIn("alice"))
			app.sqlite.run("UPDATE users SET username = NULL")
			const started = await app.get("/auth/github/start")
			const state = new URL(started.headers.get("location")!).searchParams.get("state")!
			await app.callbackWith(`code=abc&state=${state}`, `${jar(started)}; ${signedIn}`)
			expect(count(app.sqlite, "accounts")).toBe(1)
			expect(usernames(app)).toEqual([null])
		})
	})

	test("denied: the player said no at GitHub", async () => {
		const app = setup()
		const started = await app.get("/auth/github/start")
		const response = await app.callbackWith("error=access_denied&state=whatever", jar(started))
		landed(response, "denied")
		expect(app.http.requests).toHaveLength(0)
	})

	test("state_mismatch: a state that is not the cookie's, no cookie, no code, another provider", async () => {
		const app = setup()
		const started = await app.get("/auth/github/start")
		landed(await app.callbackWith("code=abc&state=forged", jar(started)), "state_mismatch")
		landed(await app.callbackWith("code=abc&state=forged"), "state_mismatch")
		landed(await app.callbackWith("state=forged", jar(started)), "state_mismatch")
		landed(await app.callbackWith("", jar(started)), "state_mismatch")

		const cookie = decodeURIComponent(jar(started).split("=")[1]!)
		const google = jar(started).replace(
			encodeURIComponent(cookie),
			encodeURIComponent(cookie.replace("github", "google")),
		)
		const state = new URL(started.headers.get("location")!).searchParams.get("state")!
		landed(await app.callbackWith(`code=abc&state=${state}`, google), "state_mismatch")
		landed(
			await app.callbackWith(
				`code=abc&state=${state}`,
				`oauth_state=${encodeURIComponent("not json")}`,
			),
			"state_mismatch",
		)
		expect(app.http.requests).toHaveLength(0)
		expect(count(app.sqlite, "users")).toBe(0)
	})

	test("token_exchange: GitHub answers 200 with an error for a bad code", async () => {
		const app = setup({
			answers: { ...happy(), [TOKEN_URL]: ok({ error: "bad_verification_code" }) },
		})
		landed(await app.signIn(), "token_exchange")
		expect(app.http.requests).toHaveLength(1)
		expect(count(app.sqlite, "users")).toBe(0)
	})

	test("profile: a response that does not decode", async () => {
		for (const answers of [
			{ ...happy(), [TOKEN_URL]: ok({ unexpected: true }) },
			{ ...happy(), [USER_URL]: { status: 401, body: { message: "Bad credentials" } } },
			{ ...happy(), [USER_URL]: ok({ ...octocat, id: "583231" }) },
			{ ...happy(), [EMAILS_URL]: ok({ message: "not a list" }) },
		] satisfies Array<Record<string, Answer>>) {
			const app = setup({ answers })
			landed(await app.signIn(), "profile")
			expect(count(app.sqlite, "users")).toBe(0)
		}
	})

	test("email_not_verified: no primary email, or the primary one is not verified", async () => {
		for (const emails of [
			[],
			[{ email: "a@example.com", primary: false, verified: true }],
			[{ email: "a@example.com", primary: true, verified: false }],
		]) {
			const app = setup({ answers: { ...happy(), [EMAILS_URL]: ok(emails) } })
			landed(await app.signIn(), "email_not_verified")
			expect(count(app.sqlite, "users")).toBe(0)
		}
	})

	test("provider_unavailable: a 5xx is tried three times, then the player is sent back", async () => {
		const app = setup({ answers: { ...happy(), [TOKEN_URL]: { status: 503, body: {} } } })
		landed(await app.signIn(), "provider_unavailable")
		expect(app.http.requests.filter((r) => r.url === TOKEN_URL)).toHaveLength(3)
		expect(count(app.sqlite, "users")).toBe(0)
	})

	test("provider_unavailable: 429 is rate limiting, not a bad profile", async () => {
		for (const url of [TOKEN_URL, USER_URL, EMAILS_URL]) {
			const app = setup({ answers: { ...happy(), [url]: { status: 429, body: {} } } })
			landed(await app.signIn(), "provider_unavailable")
			expect(app.http.requests.filter((r) => r.url === url)).toHaveLength(3)
			expect(count(app.sqlite, "users")).toBe(0)
		}
	})

	test("provider_unavailable: a network failure on the profile is retried the same way", async () => {
		const app = setup({ answers: { ...happy(), [USER_URL]: down } })
		landed(await app.signIn(), "provider_unavailable")
		expect(app.http.requests.filter((r) => r.url === USER_URL)).toHaveLength(3)
		expect(app.http.requests.filter((r) => r.url === TOKEN_URL)).toHaveLength(1)
	})

	test("a provider that recovers within two retries signs the player in", async () => {
		const app = setup({
			answers: {
				...happy(),
				[TOKEN_URL]: {
					status: 502,
					body: {},
					next: { status: 502, body: {}, next: ok({ access_token: ACCESS_TOKEN }) },
				},
			},
		})
		const response = await app.signIn()
		expect(response.headers.get("location")).toBe("/lobby")
		expect(app.http.requests.filter((r) => r.url === TOKEN_URL)).toHaveLength(3)
		expect(count(app.sqlite, "users")).toBe(1)
	})

	test("D1 is retried twice, then the answer is 503", async () => {
		const worked = await setup({ failFirst: 2 }).signIn()
		expect(worked.headers.get("location")).toBe("/lobby")

		const app = setup({ failFirst: 3 })
		const response = await app.signIn()
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual({ error: "D1Failed" })
		expect(count(app.sqlite, "users")).toBe(0)
	})

	test("D1 failing never repeats the code exchange, which GitHub accepts once", async () => {
		const app = setup({ failFirst: 3 })
		await app.signIn()
		expect(app.http.requests.filter((r) => r.url === TOKEN_URL)).toHaveLength(1)
	})

	test("a session insert that keeps failing ends in 503 with one user and account, which the next sign-in reuses", async () => {
		const app = setup()
		app.sqlite.run(
			"CREATE TRIGGER no_sessions BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'no'); END",
		)
		const failed = await app.signIn()
		expect(failed.status).toBe(503)
		// The user and account batch committed on the first try, and each retry found that account.
		expect(count(app.sqlite, "users")).toBe(1)
		expect(count(app.sqlite, "accounts")).toBe(1)
		expect(count(app.sqlite, "sessions")).toBe(0)

		app.sqlite.run("DROP TRIGGER no_sessions")
		const retried = await app.signIn()
		expect(retried.headers.get("location")).toBe("/lobby")
		expect(count(app.sqlite, "users")).toBe(1)
		expect(count(app.sqlite, "sessions")).toBe(1)
	})

	test("the name is GitHub's name, or the login, trimmed to 32 characters", async () => {
		const names = async (user: { name: string | null }) => {
			const app = setup({ answers: { ...happy(), [USER_URL]: ok({ ...octocat, ...user }) } })
			await app.signIn()
			return (app.sqlite.query("SELECT display_name FROM users").get() as { display_name: string })
				.display_name
		}
		expect(await names({ name: null })).toBe("octocat")
		expect(await names({ name: "   " })).toBe("octocat")
		expect(await names({ name: "  Mona  " })).toBe("Mona")
		expect(await names({ name: "x".repeat(40) })).toBe("x".repeat(32))
	})
})

describe("provider calls on the test clock", () => {
	const request = HttpClientRequest.get("https://provider.example/profile")
	test("a request that never answers is ProviderUnavailable after 10 seconds", async () => {
		const hang = Layer.succeed(
			HttpClient.HttpClient,
			HttpClient.make(() => Effect.never),
		)
		const error = await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* Effect.forkChild(
					requestJson(request, Schema.Unknown).pipe(Effect.flip),
				)
				yield* TestClock.adjust("9 seconds")
				expect(fiber.pollUnsafe()).toBeUndefined()
				yield* TestClock.adjust("1 second")
				return yield* Fiber.join(fiber)
			}).pipe(Effect.provide(Layer.mergeAll(TestClock.layer(), hang))),
		)
		expect(error._tag).toBe("ProviderUnavailable")
	})

	test("a 5xx is retried after 200 ms, twice, and then escapes", async () => {
		const seen = { calls: 0 }
		const client = HttpClient.make((req) =>
			Effect.sync(() => {
				seen.calls++
				return HttpClientResponse.fromWeb(req, new Response("{}", { status: 503 }))
			}),
		)
		const error = await Effect.runPromise(
			Effect.gen(function* () {
				const fiber = yield* Effect.forkChild(
					exchangeCode(github, "code", "verifier").pipe(Effect.flip),
				)
				yield* TestClock.adjust("199 millis")
				expect(seen.calls).toBe(1)
				yield* TestClock.adjust("1 millis")
				expect(seen.calls).toBe(2)
				yield* TestClock.adjust("200 millis")
				return yield* Fiber.join(fiber)
			}).pipe(
				Effect.provide(
					Layer.mergeAll(
						TestClock.layer(),
						Layer.succeed(HttpClient.HttpClient, client),
						Layer.succeed(OAuthConfig, clients),
					),
				),
			),
		)
		expect(seen.calls).toBe(3)
		expect(error._tag).toBe("ProviderUnavailable")
	})
})

describe("the landing page contract", () => {
	test("signin_error is one of the SignInError values", async () => {
		const app = setup({ answers: { ...happy(), [TOKEN_URL]: { status: 503, body: {} } } })
		const value = new URL(
			(await app.signIn()).headers.get("location")!,
			"http://localhost",
		).searchParams.get("signin_error")
		expect(Schema.is(SignInError)(value)).toBe(true)
		expect(Schema.is(SignInError)("whatever")).toBe(false)
	})
})

describe("the github routes", () => {
	test("without client credentials there are no routes, and the other routes still work", async () => {
		const app = setup({ oauth: {} })
		expect((await app.get("/auth/github/start")).status).toBe(404)
		expect((await app.callbackWith("code=a&state=b")).status).toBe(404)
		expect((await app.get("/api/health")).status).toBe(200)
	})
})

describe("oauthClients", () => {
	const env = (id: string | undefined, secret: string | undefined) => ({
		githubClientId: Option.fromNullishOr(id),
		githubClientSecret: Option.map(Option.fromNullishOr(secret), Redacted.make),
		googleClientId: Option.none(),
		googleClientSecret: Option.none(),
	})

	test("an id and a secret make a client, with the callback on the first origin", () => {
		expect(
			oauthClients("http://localhost:5173, http://192.168.1.5:5173", env("id", "secret")),
		).toEqual({
			github: {
				clientId: "id",
				clientSecret: Redacted.make("secret"),
				redirectUri: "http://localhost:5173/auth/github/callback",
			},
		})
	})

	test("unset or empty values make no client", () => {
		for (const [id, secret] of [
			[undefined, undefined],
			["id", undefined],
			[undefined, "secret"],
			["", ""],
			["id", ""],
			["", "secret"],
		] as const) {
			expect(oauthClients(ORIGIN, env(id, secret))).toEqual({})
		}
	})
})
