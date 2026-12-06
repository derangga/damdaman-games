import { Effect, Schema } from "effect"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import { OAuthFailed, displayName, requestJson } from "../domain/oauth.ts"
import type { OAuthProvider } from "../domain/oauth.ts"

/** The OpenID Connect userinfo endpoint. The identity comes from here, so the `id_token` is never read. */
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"

const GoogleUser = Schema.Struct({
	sub: Schema.String,
	email: Schema.String,
	email_verified: Schema.Boolean,
	name: Schema.optional(Schema.String),
	picture: Schema.optional(Schema.NullOr(Schema.String)),
})

const fetchIdentity = Effect.fn("google.fetchIdentity")(function* (accessToken: string) {
	const user = yield* requestJson(
		HttpClientRequest.get(USERINFO_URL).pipe(
			HttpClientRequest.acceptJson,
			HttpClientRequest.bearerToken(accessToken),
		),
		GoogleUser,
	)
	if (!user.email_verified) {
		return yield* new OAuthFailed({ step: "email_not_verified" })
	}
	return {
		providerUserId: user.sub,
		email: user.email,
		// Google's name, else the part of the email before the `@`.
		displayName: displayName(user.name, user.email.split("@")[0] ?? ""),
		avatarUrl: user.picture || null,
	}
})

export const google: OAuthProvider = {
	name: "google",
	authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
	tokenUrl: "https://oauth2.googleapis.com/token",
	scope: "openid email profile",
	fetchIdentity,
}
