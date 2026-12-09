import { Api, SessionToken } from "@damdaman/protocol"
import type { UserId, Username } from "@damdaman/protocol"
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
	deleteUser,
	deleteUserSessions,
	findSession,
	loadMe,
	loadProvider,
	setUsername,
} from "../domain/auth.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import { onlyD1, unavailableAs } from "./respond.ts"
import { checkOrigin } from "./socket.ts"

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
			const profile = yield* loadMe(userId)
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

/**
 * PATCH /api/me/username: the player picks a username. The user comes from the session, and the Origin is checked like
 * every write. A payload that is not a `Username` is 400 before this runs. 204, or `UsernameTaken` 409 when another
 * user holds it. A D1 failure retries once, and `UsernameTaken` is a different tag, so it is never retried.
 */
const changeUsername = (appOrigin: string) =>
	Effect.fn("http.setUsername")(
		function* ({ username }: { readonly username: Username }) {
			const { userId } = yield* Api.CurrentSession
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			yield* setUsername(userId, username)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.fail(new Api.BadOrigin()),
					UsernameTaken: () => Effect.fail(new Api.UsernameTaken()),
					D1Failed: unavailableAs("D1Failed", Api.D1Failed),
				}),
			),
	)

/** Expires the session cookie on the response of this request. */
const expireSessionCookie = (cookie: SessionCookie) => {
	const { maxAge: _maxAge, ...attributes } = cookie.options
	return HttpEffect.appendPreResponseHandler((_request, response) =>
		Effect.succeed(HttpServerResponse.expireCookieUnsafe(response, cookie.name, attributes)),
	)
}

/** POST /auth/logout: delete the session row and expire the cookie. Always 204, so signing out twice is fine. */
const logout = (cookie: SessionCookie) =>
	Effect.fn("http.logout")(
		function* () {
			const request = yield* HttpServerRequest.HttpServerRequest
			const token = Schema.decodeUnknownOption(SessionToken)(request.cookies[cookie.name])
			if (Option.isSome(token)) {
				yield* deleteSession(token.value)
			}
			yield* expireSessionCookie(cookie)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTag("D1Failed", unavailableAs("D1Failed", Api.D1Failed)),
			),
	)

/** The last call of "Delete an account": a socket that passed the session check before the sessions went can reach the emptied User object, so close it again. The account is gone, so a failure is only logged. */
const sweepUser = Effect.fn("http.sweepUser")(
	function* (userId: UserId) {
		yield* retryRpc(UserNs.use((users) => users.closeAccount(userId)))
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				RpcFailed: (error) => Effect.logWarning("http.sweepUser", error),
				InMatch: (error) => Effect.logWarning("http.sweepUser", error),
			}),
		),
)

/**
 * DELETE /api/me: "Delete an account". The user comes from the session, never from the request. The User object is
 * asked first, so a player in a match stays signed in (409). Then the sessions go and the cookie expires, so a later
 * failure still signs this browser out and no tab can open a socket. Every step is safe to run twice, so a D1 failure
 * retries the whole handler once; a step that still fails answers 503 and the account remains. A last `closeAccount` after the delete closes stragglers.
 */
const deleteMe = (cookie: SessionCookie, appOrigin: string) =>
	Effect.fn("http.deleteMe")(
		function* () {
			const { userId } = yield* Api.CurrentSession
			const request = yield* HttpServerRequest.HttpServerRequest
			yield* checkOrigin(appOrigin, request.headers.origin)
			yield* retryRpc(UserNs.use((users) => users.checkClosable(userId)))
			yield* deleteUserSessions(userId)
			yield* expireSessionCookie(cookie)
			yield* retryRpc(UserNs.use((users) => users.closeAccount(userId)))
			yield* deleteUser(userId)
			yield* sweepUser(userId)
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					BadOrigin: () => Effect.fail(new Api.BadOrigin()),
					InMatch: () => Effect.fail(new Api.InMatch()),
					D1Failed: unavailableAs("D1Failed", Api.D1Failed),
					RpcFailed: unavailableAs("UserUnavailable", Api.UserUnavailable),
				}),
			),
	)

/** The `auth` group of `Api.DamdamanApi`. */
export const authGroup = (cookie: SessionCookie, appOrigin: string) =>
	HttpApiBuilder.group(Api.DamdamanApi, "auth", (handlers) =>
		handlers
			.handle("me", me(cookie))
			.handle("logout", logout(cookie))
			.handle("setUsername", ({ payload }) => changeUsername(appOrigin)(payload))
			.handle("deleteMe", deleteMe(cookie, appOrigin)),
	)
