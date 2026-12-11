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

/** `__Host-` needs `Secure`, so the two travel together. */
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

export const authenticateSession = (cookie: SessionCookie) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest
		const token = yield* Schema.decodeUnknownEffect(SessionToken)(request.cookies[cookie.name])
		return { token, ...(yield* findSession(token)) }
	}).pipe(Effect.catchTag("SchemaError", () => Effect.fail(new NotSignedIn())))

export const authenticate = (cookie: SessionCookie) =>
	authenticateSession(cookie).pipe(Effect.map((session) => session.userId))

const setSessionCookie = (cookie: SessionCookie, token: SessionToken) =>
	HttpEffect.appendPreResponseHandler((_request, response) =>
		Effect.succeed(
			HttpServerResponse.setCookieUnsafe(response, cookie.name, token, cookie.options),
		),
	)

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

/** An extended session gets its cookie again, so the cookie cannot die before the row it points at. */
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

/** A D1 failure retries once. `UsernameTaken` is a different tag, so it is never retried. */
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

const expireSessionCookie = (cookie: SessionCookie) => {
	const { maxAge: _maxAge, ...attributes } = cookie.options
	return HttpEffect.appendPreResponseHandler((_request, response) =>
		Effect.succeed(HttpServerResponse.expireCookieUnsafe(response, cookie.name, attributes)),
	)
}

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

// A socket that passed the session check before the sessions went can reach the emptied User object: close it again.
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

// Order matters: ask the User object first, so a player in a match stays signed in (409). Drop the sessions next,
// so a later failure still signs this browser out and no tab can open a socket. Every step is safe to run twice.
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

export const authGroup = (cookie: SessionCookie, appOrigin: string) =>
	HttpApiBuilder.group(Api.DamdamanApi, "auth", (handlers) =>
		handlers
			.handle("me", me(cookie))
			.handle("logout", logout(cookie))
			.handle("setUsername", ({ payload }) => changeUsername(appOrigin)(payload))
			.handle("deleteMe", deleteMe(cookie, appOrigin)),
	)
