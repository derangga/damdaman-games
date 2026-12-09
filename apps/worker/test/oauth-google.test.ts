import { describe, expect, test } from "bun:test"
import { Effect, Layer, Match, Option, Redacted } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import * as HttpRouter from "effect/http/HttpRouter"
import { OAuthConfig } from "../src/domain/oauth.ts"
import type { OAuthClients, ProviderName } from "../src/domain/oauth.ts"
import { layerOAuthRoutes, layerRoutes } from "../src/http/routes.ts"
import { oauthClients } from "../src/config.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeRateLimiter, fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"

const ORIGIN = "http://localhost:5173"
const clients: OAuthClients = {
	github: {
		clientId: "gh-client",
		clientSecret: Redacted.make("gh-secret"),
		redirectUri: `${ORIGIN}/auth/github/callback`,
	},
	google: {
		clientId: "google-client",
		clientSecret: Redacted.make("google-secret"),
		redirectUri: `${ORIGIN}/auth/google/callback`,
	},
}

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token"
const GITHUB_USER_URL = "https://api.github.com/user"
const GITHUB_EMAILS_URL = "https://api.github.com/user/emails"
const ACCESS_TOKEN = "ya29.secret_access_token"

type Json =
	| string
	| number
	| boolean
	| null
	| ReadonlyArray<Json>
	| { readonly [key: string]: Json }

type Answer = { status?: number; body: Json }

const ok = (body: Json): Answer => ({ body })

const ada = {
	sub: "110169484474386276334",
	email: "ada@example.com",
	email_verified: true,
	name: "Ada Lovelace",
	picture: "https://lh3.googleusercontent.com/a/ada.png",
}

const happy = (): Record<string, Answer> => ({
	[GOOGLE_TOKEN_URL]: ok({ access_token: ACCESS_TOKEN, token_type: "Bearer", id_token: "x.y.z" }),
	[USERINFO_URL]: ok(ada),
	[GITHUB_TOKEN_URL]: ok({ access_token: "gho_token", token_type: "bearer" }),
	[GITHUB_USER_URL]: ok({ id: 583_231, login: "octocat", name: "Octo", avatar_url: null }),
	[GITHUB_EMAILS_URL]: ok([{ email: "octocat@example.com", primary: true, verified: true }]),
})

/** A fake `HttpClient` that answers by URL and keeps every request it saw. */
const fakeHttp = (answers: Record<string, Answer>) => {
	const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = []
	const client = HttpClient.make((request) =>
		Effect.gen(function* () {
			const body = Match.value(request.body).pipe(
				Match.tag("Uint8Array", (raw) => new TextDecoder().decode(raw.body)),
				Match.orElse(() => ""),
			)
			requests.push({ url: request.url, headers: { ...request.headers }, body })
			const answer = answers[request.url]
			if (answer === undefined) {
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
	options: { answers?: Record<string, Answer>; oauth?: OAuthClients; failUsers?: number } = {},
) => {
	const db = memoryDb({})
	const users = fakeUserNs({ failFirst: options.failUsers })
	const http = fakeHttp(options.answers ?? happy())
	const oauth = options.oauth ?? clients
	const routes = Layer.mergeAll(
		layerRoutes({ devAuth: true, localDev: true, sessionCookieSecure: false, appOrigin: ORIGIN }),
		layerOAuthRoutes({ sessionCookieSecure: false, oauth }),
	).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				fakeRoomNs().layer,
				users.layer,
				Layer.succeed(OAuthConfig, oauth),
				http.layer,
				fakeRateLimiter().layer,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const get = (path: string, cookie?: string) =>
		handler(new Request(`http://localhost${path}`, cookie ? { headers: { cookie } } : undefined))
	return {
		sqlite: db.sqlite,
		http,
		users,
		get,
		/** What a browser does: visit `/start`, remember the cookie, and come back with `code` and the state. `session` is a cookie the browser already holds. */
		signIn: async (provider: ProviderName, session?: string) => {
			const started = await get(`/auth/${provider}/start`)
			const jar = started.headers.getSetCookie().map((c) => c.split(";")[0]!)
			const state = new URL(started.headers.get("location")!).searchParams.get("state")!
			return get(
				`/auth/${provider}/callback?code=abc&state=${state}`,
				[...jar, ...(session === undefined ? [] : [session])].join("; "),
			)
		},
	}
}

const sessionJar = (response: Response) =>
	response.headers
		.getSetCookie()
		.find((c) => c.startsWith("session="))!
		.split(";")[0]!

const landed = (response: Response, error: string) => {
	expect(response.status).toBe(302)
	expect(response.headers.get("location")).toBe(`/?signin_error=${error}`)
	expect(response.headers.getSetCookie().some((c) => c.startsWith("session="))).toBe(false)
}

const count = (sqlite: ReturnType<typeof setup>["sqlite"], table: string) =>
	(sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

const meOf = async (app: ReturnType<typeof setup>, response: Response) =>
	((await (await app.get("/api/me", sessionJar(response))).json()) as { userId: string }).userId

describe("GET /auth/google/start", () => {
	test("redirects to Google with the scope, the redirect and the S256 challenge", async () => {
		const response = await setup().get("/auth/google/start")
		expect(response.status).toBe(302)

		const cookie = response.headers.getSetCookie().find((c) => c.startsWith("oauth_state="))!
		const saved = JSON.parse(decodeURIComponent(cookie.split(";")[0]!.split("=")[1]!)) as {
			provider: string
			state: string
			verifier: string
		}
		const location = new URL(response.headers.get("location")!)
		expect(`${location.origin}${location.pathname}`).toBe(
			"https://accounts.google.com/o/oauth2/v2/auth",
		)
		expect(Object.fromEntries(location.searchParams)).toEqual({
			client_id: "google-client",
			redirect_uri: `${ORIGIN}/auth/google/callback`,
			response_type: "code",
			scope: "openid email profile",
			state: saved.state,
			code_challenge: new Bun.CryptoHasher("sha256").update(saved.verifier).digest("base64url"),
			code_challenge_method: "S256",
		})
		expect(saved.provider).toBe("google")
	})
})

describe("GET /auth/google/callback", () => {
	test("a new player: user, account and session rows, then /lobby", async () => {
		const app = setup()
		const response = await app.signIn("google")
		expect(response.status).toBe(302)
		expect(response.headers.get("location")).toBe("/lobby")
		expect(sessionJar(response)).toStartWith("session=")

		expect(count(app.sqlite, "users")).toBe(1)
		expect(app.sqlite.query("SELECT display_name, avatar_url FROM users").get()).toEqual({
			display_name: "Ada Lovelace",
			avatar_url: ada.picture,
		})
		expect(
			app.sqlite.query("SELECT provider, provider_user_id, email FROM accounts").get(),
		).toEqual({ provider: "google", provider_user_id: ada.sub, email: ada.email })
		expect(count(app.sqlite, "sessions")).toBe(1)
	})

	test("/api/me names the provider the player signed in with", async () => {
		const app = setup()
		const response = await app.signIn("google")
		const me = (await (await app.get("/api/me", sessionJar(response))).json()) as {
			provider: string
		}
		expect(me.provider).toBe("google")
	})

	test("copies the profile from D1 into the player's User object after the session", async () => {
		const app = setup()
		const response = await app.signIn("google")
		const userId = await meOf(app, response)
		expect(app.users.calls).toEqual([
			{ method: "setProfile", userId, args: [{ name: "Ada Lovelace", avatarUrl: ada.picture }] },
		])
	})

	test("a returning player's profile is copied again from D1, not from the provider", async () => {
		const app = setup()
		await app.signIn("google")
		app.sqlite.run("UPDATE users SET display_name = 'Ada L.'")
		await app.signIn("google")
		expect(app.users.calls.map((call) => call.args)).toEqual([
			[{ name: "Ada Lovelace", avatarUrl: ada.picture }],
			[{ name: "Ada L.", avatarUrl: ada.picture }],
		])
	})

	test("a User object that does not answer is retried twice, then logged, and the sign-in finishes", async () => {
		const app = setup({ failUsers: 3 })
		const response = await app.signIn("google")
		expect(response.status).toBe(302)
		expect(response.headers.get("location")).toBe("/lobby")
		expect(sessionJar(response)).toStartWith("session=")
		expect(app.users.calls.map((call) => call.method)).toEqual(Array(3).fill("setProfile"))
		expect(count(app.sqlite, "sessions")).toBe(1)
	})

	test("asks Google for the token with the secret and verifier, then for the profile with it", async () => {
		const app = setup()
		await app.signIn("google")
		const [exchange, userinfo] = app.http.requests
		expect(exchange!.url).toBe(GOOGLE_TOKEN_URL)
		const form = Object.fromEntries(new URLSearchParams(exchange!.body))
		expect(form).toMatchObject({
			grant_type: "authorization_code",
			client_id: "google-client",
			client_secret: "google-secret",
			code: "abc",
			redirect_uri: `${ORIGIN}/auth/google/callback`,
		})
		expect(form["code_verifier"]).toHaveLength(43)
		expect(userinfo!.url).toBe(USERINFO_URL)
		expect(userinfo!.headers["authorization"]).toBe(`Bearer ${ACCESS_TOKEN}`)
	})

	test("the name is Google's name, else the email's local part, at most 32 characters; no picture is no avatar", async () => {
		const names = async (user: Record<string, Json>) => {
			const app = setup({ answers: { ...happy(), [USERINFO_URL]: ok(user) } })
			await app.signIn("google")
			return app.sqlite.query("SELECT display_name, avatar_url FROM users").get()
		}
		const { name: _name, picture: _picture, ...bare } = ada
		expect(await names(bare)).toEqual({ display_name: "ada", avatar_url: null })
		expect(await names({ ...bare, name: "   " })).toEqual({ display_name: "ada", avatar_url: null })
		expect(await names({ ...bare, name: "x".repeat(40) })).toEqual({
			display_name: "x".repeat(32),
			avatar_url: null,
		})
	})

	test("never an empty name: an email with no local part gives Player", async () => {
		const { name: _name, ...noName } = ada
		for (const user of [
			{ ...noName, email: "@x.com" },
			{ ...noName, name: "  ", email: "@x.com" },
		]) {
			const app = setup({ answers: { ...happy(), [USERINFO_URL]: ok(user) } })
			await app.signIn("google")
			expect(app.sqlite.query("SELECT display_name FROM users").get()).toEqual({
				display_name: "Player",
			})
		}
	})

	test("a picture that is null or empty is no avatar", async () => {
		for (const picture of [null, ""]) {
			const app = setup({ answers: { ...happy(), [USERINFO_URL]: ok({ ...ada, picture }) } })
			expect((await app.signIn("google")).headers.get("location")).toBe("/lobby")
			expect(app.sqlite.query("SELECT avatar_url FROM users").get()).toEqual({ avatar_url: null })
		}
	})

	test("email_not_verified: Google says the email is not verified", async () => {
		const app = setup({
			answers: { ...happy(), [USERINFO_URL]: ok({ ...ada, email_verified: false }) },
		})
		landed(await app.signIn("google"), "email_not_verified")
		expect(count(app.sqlite, "users")).toBe(0)
	})

	test("profile: a userinfo body that does not decode", async () => {
		const { email: _email, ...noEmail } = ada
		for (const body of [noEmail, { ...ada, email_verified: "true" }, { ...ada, sub: 7 }, []]) {
			const app = setup({ answers: { ...happy(), [USERINFO_URL]: ok(body) } })
			landed(await app.signIn("google"), "profile")
			expect(count(app.sqlite, "users")).toBe(0)
		}
	})

	test("token_exchange: Google answers 400 with an error for a bad code", async () => {
		const app = setup({
			answers: {
				...happy(),
				[GOOGLE_TOKEN_URL]: { status: 400, body: { error: "invalid_grant" } },
			},
		})
		landed(await app.signIn("google"), "token_exchange")
		expect(app.http.requests).toHaveLength(1)
		expect(count(app.sqlite, "users")).toBe(0)
	})
})

describe("one user, two providers", () => {
	test("a GitHub player links Google to their own user, and Google alone is then that user", async () => {
		const app = setup()
		const github = await app.signIn("github")
		const userId = await meOf(app, github)

		const linked = await app.signIn("google", sessionJar(github))
		expect(linked.headers.get("location")).toBe("/lobby")
		expect(count(app.sqlite, "users")).toBe(1)
		expect(count(app.sqlite, "accounts")).toBe(2)
		expect(
			app.sqlite.query("SELECT provider, user_id FROM accounts ORDER BY provider").all(),
		).toEqual([
			{ provider: "github", user_id: userId },
			{ provider: "google", user_id: userId },
		])

		const again = await app.signIn("google")
		expect(await meOf(app, again)).toBe(userId)
		expect(count(app.sqlite, "users")).toBe(1)
		expect(count(app.sqlite, "accounts")).toBe(2)
	})

	test("signed out, a Google email that matches a GitHub account is a separate user", async () => {
		const app = setup({
			answers: {
				...happy(),
				[GITHUB_EMAILS_URL]: ok([{ email: ada.email, primary: true, verified: true }]),
			},
		})
		await app.signIn("github")
		await app.signIn("google")
		expect(count(app.sqlite, "users")).toBe(2)
		expect(count(app.sqlite, "accounts")).toBe(2)
	})
})

describe("the google routes", () => {
	test("without Google credentials they are 404, and GitHub still works", async () => {
		const app = setup({ oauth: { github: clients.github! } })
		expect((await app.get("/auth/google/start")).status).toBe(404)
		expect((await app.get("/auth/google/callback?code=a&state=b")).status).toBe(404)
		expect((await app.get("/auth/github/start")).status).toBe(302)
		expect((await app.signIn("github")).headers.get("location")).toBe("/lobby")
	})
})

describe("oauthClients with Google", () => {
	const env = (google: readonly [string | undefined, string | undefined]) => ({
		githubClientId: Option.none<string>(),
		githubClientSecret: Option.none<Redacted.Redacted<string>>(),
		googleClientId: Option.fromNullishOr(google[0]),
		googleClientSecret: Option.map(Option.fromNullishOr(google[1]), Redacted.make),
	})

	test("an id and a secret make a Google client with the callback on the first origin", () => {
		expect(oauthClients(`${ORIGIN}, http://192.168.1.5:5173`, env(["id", "secret"]))).toEqual({
			google: {
				clientId: "id",
				clientSecret: Redacted.make("secret"),
				redirectUri: `${ORIGIN}/auth/google/callback`,
			},
		})
	})

	test("unset or empty values make no Google client", () => {
		for (const pair of [
			[undefined, undefined],
			["id", undefined],
			["", "secret"],
			["id", ""],
		] as const) {
			expect(oauthClients(ORIGIN, env(pair))).toEqual({})
		}
	})
})
