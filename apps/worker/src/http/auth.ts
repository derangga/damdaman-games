import { SessionToken } from "@damdaman/protocol"
import { Effect, Option, Schema } from "effect"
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
import { failed, onlyD1, unavailable } from "./respond.ts"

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

const DevSignInBody = Schema.Struct({
	name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(32)),
})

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

/** POST /auth/dev: a new user and a session, the way a real sign-in ends. Registered only in local dev. */
export const devSignIn = (cookie: SessionCookie) =>
	Effect.fn("http.devSignIn")(
		function* () {
			const { name } = yield* HttpServerRequest.schemaBodyJson(DevSignInBody)
			const { userId, token } = yield* createUserWithSession(name)
			return HttpServerResponse.jsonUnsafe({ userId, name }).pipe(
				HttpServerResponse.setCookieUnsafe(cookie.name, token, cookie.options),
			)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 2, while: onlyD1 }),
				Effect.catchTags({
					SchemaError: () => Effect.succeed(failed(400, "BadName")),
					HttpServerError: () => Effect.succeed(failed(400, "BadName")),
					D1Failed: unavailable(503, "D1Failed"),
				}),
			),
	)

/** GET /api/me */
export const me = (cookie: SessionCookie) =>
	Effect.fn("http.me")(
		function* () {
			const { userId, token, extended } = yield* authenticateSession(cookie)
			const profile = yield* loadProfile(userId)
			const provider = yield* loadProvider(userId)
			const response = HttpServerResponse.jsonUnsafe({ userId, ...profile, provider })
			// The cookie must not die before the row it points at, so an extended session gets a fresh Max-Age.
			return extended
				? response.pipe(HttpServerResponse.setCookieUnsafe(cookie.name, token, cookie.options))
				: response
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					D1Failed: unavailable(503, "D1Failed"),
				}),
			),
	)

/** POST /auth/logout: delete the session row and expire the cookie. Always 204, so signing out twice is fine. */
export const logout = (cookie: SessionCookie) =>
	Effect.fn("http.logout")(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			const token = Schema.decodeUnknownOption(SessionToken)(request.cookies[cookie.name])
			if (Option.isSome(token)) {
				yield* deleteSession(token.value)
			}
			const { maxAge: _maxAge, ...attributes } = cookie.options
			return HttpServerResponse.empty({ status: 204 }).pipe(
				HttpServerResponse.expireCookieUnsafe(cookie.name, attributes),
			)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTag("D1Failed", unavailable(503, "D1Failed")),
			),
	)
