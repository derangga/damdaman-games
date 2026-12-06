import { describe, expect, test } from "bun:test"
import { Effect, Layer, Redacted } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpRouter from "effect/http/HttpRouter"
import { OAuthConfig } from "../src/domain/oauth.ts"
import type { OAuthClients } from "../src/domain/oauth.ts"
import { layerOAuthRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeRateLimiter } from "./rate-limit-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"

const oauth: OAuthClients = {
	github: {
		clientId: "gh-client",
		clientSecret: Redacted.make("gh-secret"),
		redirectUri: "http://localhost:5173/auth/github/callback",
	},
}

/** No provider is ever called: the callbacks here fail on the state cookie, before the code exchange. */
const noHttp = Layer.succeed(
	HttpClient.HttpClient,
	HttpClient.make(() => Effect.die("the provider must not be called")),
)

const setup = (limiter: ReturnType<typeof fakeRateLimiter>) => {
	const routes = layerOAuthRoutes({ sessionCookieSecure: false, oauth }).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				memoryDb().layer,
				Layer.succeed(OAuthConfig, oauth),
				limiter.layer,
				fakeUserNs().layer,
				noHttp,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	return (path: string, ip?: string) =>
		handler(
			new Request(
				`http://localhost${path}`,
				ip ? { headers: { "cf-connecting-ip": ip } } : undefined,
			),
		)
}

describe("sign-in rate limits", () => {
	test("a client under the limit gets through, and its address is the key", async () => {
		const limiter = fakeRateLimiter({ allow: 2 })
		const get = setup(limiter)
		expect((await get("/auth/github/start", "203.0.113.7")).status).toBe(302)
		const callback = await get("/auth/github/callback?code=a&state=b", "203.0.113.7")
		expect(callback.headers.get("location")).toBe("/?signin_error=state_mismatch")
		expect(limiter.keys).toEqual(["203.0.113.7", "203.0.113.7"])
	})

	test("over the limit, start answers 429 and sets no state cookie", async () => {
		const get = setup(fakeRateLimiter({ allow: 1 }))
		expect((await get("/auth/github/start", "203.0.113.7")).status).toBe(302)
		const limited = await get("/auth/github/start", "203.0.113.7")
		expect(limited.status).toBe(429)
		expect(limited.headers.get("retry-after")).toBe("60")
		expect(await limited.json()).toEqual({ error: "RateLimited" })
		expect(limited.headers.getSetCookie()).toEqual([])
	})

	test("over the limit, the callback goes back to the landing page with rate_limited", async () => {
		const get = setup(fakeRateLimiter({ allow: 0 }))
		const limited = await get("/auth/github/callback?code=a&state=b", "203.0.113.7")
		expect(limited.status).toBe(302)
		expect(limited.headers.get("location")).toBe("/?signin_error=rate_limited")
		expect(limited.headers.getSetCookie().find((c) => c.startsWith("oauth_state="))).toStartWith(
			"oauth_state=;",
		)
	})

	test("start and callback share one allowance, and another address has its own", async () => {
		const get = setup(fakeRateLimiter({ allow: 1 }))
		expect((await get("/auth/github/start", "203.0.113.7")).status).toBe(302)
		const callback = await get("/auth/github/callback?code=a&state=b", "203.0.113.7")
		expect(callback.headers.get("location")).toBe("/?signin_error=rate_limited")
		expect((await get("/auth/github/start", "203.0.113.8")).status).toBe(302)
	})

	test("a request with no address shares the one fallback key", async () => {
		const limiter = fakeRateLimiter()
		const get = setup(limiter)
		await get("/auth/github/start")
		expect(limiter.keys).toEqual(["no-ip"])
	})

	test("a failing binding lets the request through", async () => {
		const get = setup(fakeRateLimiter({ fail: true }))
		expect((await get("/auth/github/start", "203.0.113.7")).status).toBe(302)
		const callback = await get("/auth/github/callback?code=a&state=b", "203.0.113.7")
		expect(callback.headers.get("location")).toBe("/?signin_error=state_mismatch")
	})
})
