import { Effect, Schema } from "effect"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import { OAuthFailed, requestJson } from "../domain/oauth.ts"
import type { OAuthProvider } from "../domain/oauth.ts"

const API = "https://api.github.com"

/** GitHub rejects API calls with no `User-Agent`. */
const USER_AGENT = "damdaman-games"

const GitHubUser = Schema.Struct({
	id: Schema.Int,
	login: Schema.String,
	name: Schema.NullOr(Schema.String),
	avatar_url: Schema.NullOr(Schema.String),
})

const GitHubEmails = Schema.Array(
	Schema.Struct({ email: Schema.String, primary: Schema.Boolean, verified: Schema.Boolean }),
)

const get = (path: string, accessToken: string) =>
	HttpClientRequest.get(`${API}${path}`).pipe(
		HttpClientRequest.acceptJson,
		HttpClientRequest.setHeader("User-Agent", USER_AGENT),
		HttpClientRequest.bearerToken(accessToken),
	)

/** The name the lobby shows: GitHub's `name`, else the login. At most 32 characters as a person counts them, the dev sign-in limit's intent. */
const cut = (text: string) =>
	Array.from(new Intl.Segmenter().segment(text.trim()), (part) => part.segment)
		.slice(0, 32)
		.join("")

const displayName = (user: typeof GitHubUser.Type) => {
	const name = cut(user.name ?? "")
	return name === "" ? cut(user.login) : name
}

const fetchIdentity = Effect.fn("github.fetchIdentity")(function* (accessToken: string) {
	const user = yield* requestJson(get("/user", accessToken), GitHubUser)
	const emails = yield* requestJson(get("/user/emails", accessToken), GitHubEmails)
	const primary = emails.find((entry) => entry.primary && entry.verified)
	if (primary === undefined) {
		return yield* new OAuthFailed({ step: "email_not_verified" })
	}
	return {
		providerUserId: String(user.id),
		email: primary.email,
		displayName: displayName(user),
		avatarUrl: user.avatar_url,
	}
})

export const github: OAuthProvider = {
	name: "github",
	authorizeUrl: "https://github.com/login/oauth/authorize",
	tokenUrl: "https://github.com/login/oauth/access_token",
	scope: "read:user user:email",
	fetchIdentity,
}
