import { SessionToken } from "@damdaman/protocol"
import { Effect, Schema } from "effect"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import { SESSION_MS, createUserWithSession, findSession, loadProfile } from "../domain/auth.ts"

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

const failed = (status: number, error: string) =>
	HttpServerResponse.jsonUnsafe({ error }, { status })

const onlyD1 = (error: { readonly _tag: string }) => error._tag === "D1Failed"

/** The signed-in user of this request. The room socket's upgrade reuses it. */
export const authenticate = (cookie: SessionCookie) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest
		const token = yield* Schema.decodeUnknownEffect(SessionToken)(request.cookies[cookie.name])
		return yield* findSession(token)
	})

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
					D1Failed: () => Effect.succeed(failed(503, "D1Failed")),
				}),
			),
	)

/** GET /api/me */
export const me = (cookie: SessionCookie) =>
	Effect.fn("http.me")(
		function* () {
			const userId = yield* authenticate(cookie)
			const profile = yield* loadProfile(userId)
			return HttpServerResponse.jsonUnsafe({ userId, ...profile })
		},
		(effect) =>
			effect.pipe(
				Effect.retry({ times: 1, while: onlyD1 }),
				Effect.catchTags({
					SchemaError: () => Effect.succeed(failed(401, "NotSignedIn")),
					NotSignedIn: () => Effect.succeed(failed(401, "NotSignedIn")),
					D1Failed: () => Effect.succeed(failed(503, "D1Failed")),
				}),
			),
	)
