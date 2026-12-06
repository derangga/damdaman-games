import type { UserId } from "@damdaman/protocol"
import { Effect, Option, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import {
	CallbackQuery,
	StateCookie,
	authorizeUrl,
	clientOf,
	copyProfile,
	exchangeCode,
	fetchIdentity,
	newOAuthState,
	signIn,
	verifyCallback,
} from "../domain/oauth.ts"
import type { OAuthProvider, SignInError } from "../domain/oauth.ts"
import { authenticate } from "./auth.ts"
import type { SessionCookie } from "./auth.ts"
import { RateLimiter, SIGN_IN_LIMIT } from "../services/rate-limit.ts"
import { failed, onlyD1, unavailable } from "./respond.ts"

/** How long a player has to sign in at the provider. */
const STATE_MS = 10 * 60 * 1000

/** Lax, not Strict: the callback is a redirect from another site, and the browser drops a Strict cookie there. */
const stateCookie = (session: SessionCookie) => ({
	name: session.options.secure ? "__Host-oauth_state" : "oauth_state",
	options: {
		httpOnly: true,
		secure: session.options.secure,
		sameSite: "lax",
		path: "/",
		maxAge: STATE_MS,
	} as const,
})

const DecodeStateCookie = Schema.fromJsonString(StateCookie)

/**
 * "Rate limits": the start and callback routes share one allowance for each client address. Cloudflare sets
 * `cf-connecting-ip`; where it is missing (local dev) every request shares the one key `no-ip`.
 */
const limitByIp = Effect.fn("http.limitByIp")(function* () {
	const request = yield* HttpServerRequest.HttpServerRequest
	const limiter = yield* RateLimiter
	yield* limiter.check(request.headers["cf-connecting-ip"] ?? "no-ip")
})

/** GET /auth/:provider/start: remember the state and the verifier, then go to the provider. */
export const start = (provider: OAuthProvider, session: SessionCookie) => {
	const state = stateCookie(session)
	return Effect.fn(`http.oauth.${provider.name}.start`)(
		function* () {
			yield* limitByIp()
			const client = yield* clientOf(provider.name)
			const pkce = yield* newOAuthState
			const saved = JSON.stringify({
				provider: provider.name,
				state: pkce.state,
				verifier: pkce.verifier,
			})
			return HttpServerResponse.redirect(authorizeUrl(provider, client, pkce)).pipe(
				HttpServerResponse.setCookieUnsafe(state.name, saved, state.options),
			)
		},
		(effect) =>
			effect.pipe(
				Effect.catchTag("RateLimited", () =>
					Effect.succeed(
						failed(429, "RateLimited").pipe(
							HttpServerResponse.setHeader("retry-after", String(SIGN_IN_LIMIT.period)),
						),
					),
				),
			),
	)
}

/** A cookie that is not a session is the same as no session. A player who is signed in gets the provider linked. */
const signedInUser = Effect.fn("http.oauth.signedInUser")(
	function* (session: SessionCookie) {
		return Option.some(yield* authenticate(session))
	},
	(effect) =>
		effect.pipe(
			Effect.catchTag("NotSignedIn", () => Effect.succeed(Option.none<UserId>())),
			Effect.retry({ times: 2, while: onlyD1 }),
		),
)

/** GET /auth/:provider/callback: the sign-in call graph in "Sign in". Every failure but D1 ends on the landing page. */
export const callback = (provider: OAuthProvider, session: SessionCookie) => {
	const state = stateCookie(session)
	const { maxAge: _maxAge, ...expiry } = state.options
	const clearState = HttpServerResponse.expireCookieUnsafe(state.name, expiry)
	const landing = (error: SignInError) =>
		HttpServerResponse.redirect(`/?signin_error=${error}`).pipe(clearState)
	return Effect.fn(`http.oauth.${provider.name}.callback`)(
		function* () {
			yield* limitByIp()
			const query = yield* HttpServerRequest.schemaSearchParams(CallbackQuery)
			const request = yield* HttpServerRequest.HttpServerRequest
			const saved = yield* Schema.decodeUnknownEffect(DecodeStateCookie)(
				request.cookies[state.name],
			)
			const { code, verifier } = yield* verifyCallback(provider.name, query, saved)
			const accessToken = yield* exchangeCode(provider, code, verifier)
			const identity = yield* fetchIdentity(provider, accessToken)
			const signedIn = yield* signedInUser(session)
			const { userId, token } = yield* signIn(provider.name, identity, signedIn)
			yield* copyProfile(userId)
			return HttpServerResponse.redirect("/lobby").pipe(
				HttpServerResponse.setCookieUnsafe(session.name, token, session.options),
				clearState,
			)
		},
		(effect) =>
			effect.pipe(
				Effect.catchTags({
					RateLimited: () => Effect.succeed(landing("rate_limited")),
					SchemaError: () => Effect.succeed(landing("state_mismatch")),
					OAuthFailed: (error) => Effect.succeed(landing(error.step)),
					ProviderUnavailable: (error) =>
						Effect.logError("ProviderUnavailable", error).pipe(
							Effect.as(landing("provider_unavailable")),
						),
					D1Failed: unavailable(503, "D1Failed"),
				}),
			),
	)
}
