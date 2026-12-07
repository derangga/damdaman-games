import { Api, SessionToken } from "@damdaman/protocol"
import { Effect, Option, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import * as HttpEffect from "effect/http/HttpEffect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import {
	NotSignedIn,
	SESSION_MS,
	createUserWithSession,
	deleteSession,
	findSession,
	loadProfile,
	loadProvider,
} from "../domain/auth.ts"
import { onlyD1, unavailableAs } from "./respond.ts"

/** Cookie name and flags from `SESSION_COOKIE_SECURE`. `__Host-` needs `Secure`, so the two travel together. */
export const sessionCookie = (secure: boolean) => ({
	name: secure ? "__Host-session" : "session",
	options: {
		httpOnly: true,
		secure,
		sameSite: "lax",
		path: "/",
		maxAge: SESSION_MS,
	} as const,
})
export type SessionCookie = ReturnType<typeof sessionCookie>

/** The session of this request: its user, its token, and whether `findSession` just extended it. A cookie that is not a token is the same as no session. */
export const authenticateSession = (cookie: SessionCookie) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest
		const token = yield* Schema.decodeUnknownEffect(SessionToken)(request.cookies[cookie.name])
		return { token, ...(yield* findSession(token)) }
	}).pipe(Effect.catchTag("SchemaError", () => Effect.fail(new NotSignedIn())))

/** The signed-in user of this request. The room socket's upgrade reuses it. */
export const authenticate = (cookie: SessionCookie) =>
	authenticateSession(cookie).pipe(Effect.map((session) => session.userId))

/** Sends the session cookie with the response of this request, with a fresh `Max-Age`. */
const setSessionCookie = (cookie: SessionCookie, token: SessionToken) =>
	HttpEffect.appendPreResponseHandler((_request, response) =>
		Effect.succeed(
			HttpServerResponse.setCookieUnsafe(response, cookie.name, token, cookie.options),
		),
	)

/** POST /auth/dev: a new user and a session, the way a real sign-in ends. Registered only in local dev. */
export const devSignIn = (cookie: SessionCookie) =>
	Effect.fn("http.devSignIn")(
		function* (name: string) {
			const { userId, token } = yield* createUserWithSession(name)
			yield* setSessionCookie(cookie, token)
			return { userId, name }
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 2, while: onlyD1 }),
				Effect.catchTag("D1Failed", unavailableAs("D1Failed", Api.D1Failed)),
			),
	)

/** GET /api/me: the signed-in player's profile. An extended session gets its cookie again, so it cannot die before the row it points at. */
const me = (cookie: SessionCookie) =>
	Effect.fn("http.me")(
		function* () {
			const { userId, token, extended } = yield* Api.CurrentSession
			const profile = yield* loadProfile(userId)
			const provider = yield* loadProvider(userId)
			if (extended) {
				yield* setSessionCookie(cookie, token)
			}
			return { userId, ...profile, provider }
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					NotSignedIn: () => Effect.fail(new Api.NotSignedIn()),
					D1Failed: unavailableAs("D1Failed", Api.D1Failed),
				}),
			),
	)

/** POST /auth/logout: delete the session row and expire the cookie. Always 204, so signing out twice is fine. */
const logout = (cookie: SessionCookie) =>
	Effect.fn("http.logout")(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			const token = Schema.decodeUnknownOption(SessionToken)(request.cookies[cookie.name])
			if (Option.isSome(token)) {
				yield* deleteSession(token.value)
			}
			const { maxAge: _maxAge, ...attributes } = cookie.options
			yield* HttpEffect.appendPreResponseHandler((_request, response) =>
				Effect.succeed(HttpServerResponse.expireCookieUnsafe(response, cookie.name, attributes)),
			)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTag("D1Failed", unavailableAs("D1Failed", Api.D1Failed)),
			),
	)

/** The `auth` group of `Api.DamdamanApi`. */
export const authGroup = (cookie: SessionCookie) =>
	HttpApiBuilder.group(Api.DamdamanApi, "auth", (handlers) =>
		handlers.handle("me", me(cookie)).handle("logout", logout(cookie)),
	)
