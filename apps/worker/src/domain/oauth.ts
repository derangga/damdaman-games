import { UserId } from "@damdaman/protocol"
import { Clock, Context, Effect, Option, Predicate, Redacted, Schedule, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as Base64Url from "effect/encoding/Base64Url"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import { Db } from "../services/db.ts"
import { retryRpc } from "../services/rpc-retry.ts"
import { UserNs } from "../services/user-ns.ts"
import {
	createSession,
	fillUsername,
	firstRow,
	insertUserWithUsername,
	loadProfile,
} from "./auth.ts"
import { newUserId } from "./ids.ts"
import { localPart } from "./username.ts"

export const ProviderName = Schema.Literals(["github", "google"])
export type ProviderName = typeof ProviderName.Type

const OAuthStep = Schema.Literals([
	"state_mismatch",
	"token_exchange",
	"profile",
	"email_not_verified",
	"denied",
])

export class OAuthFailed extends Schema.TaggedError<OAuthFailed>()("OAuthFailed", {
	step: OAuthStep,
}) {}

/** The web client reads this list. */
export const SignInError = Schema.Literals([
	...OAuthStep.literals,
	"provider_unavailable",
	"rate_limited",
])
export type SignInError = typeof SignInError.Type

export class ProviderUnavailable extends Schema.TaggedError<ProviderUnavailable>()(
	"ProviderUnavailable",
	{ message: Schema.String },
) {}

export const StateCookie = Schema.Struct({
	provider: ProviderName,
	state: Schema.String,
	verifier: Schema.String,
})
export type StateCookie = typeof StateCookie.Type

export const CallbackQuery = Schema.Union([
	Schema.Struct({ error: Schema.String }),
	Schema.Struct({ code: Schema.String, state: Schema.String }),
])
export type CallbackQuery = typeof CallbackQuery.Type

/** GitHub answers 200 with `{ error }` for a bad code. Google answers 400 with the same field. */
const TokenResponse = Schema.Union([
	Schema.Struct({ access_token: Schema.String }),
	Schema.Struct({ error: Schema.String }),
])

export type Identity = {
	readonly providerUserId: string
	readonly email: string
	readonly displayName: string
	readonly avatarUrl: string | null
}

/** Counts graphemes, so an emoji is never cut in half. */
const cut = (text: string) =>
	Array.from(new Intl.Segmenter().segment(text.trim()), (part) => part.segment)
		.slice(0, 32)
		.join("")

export const displayName = (preferred: string | undefined, fallback: string) => {
	const name = cut(preferred ?? "")
	return name !== "" ? name : cut(fallback) || "Player"
}

export type OAuthProvider = {
	readonly name: ProviderName
	readonly authorizeUrl: string
	readonly tokenUrl: string
	readonly scope: string
	readonly fetchIdentity: (
		accessToken: string,
	) => Effect.Effect<Identity, OAuthFailed | ProviderUnavailable, HttpClient.HttpClient>
}

export type OAuthClient = {
	readonly clientId: string
	readonly clientSecret: Redacted.Redacted<string>
	readonly redirectUri: string
}
export type OAuthClients = Partial<Record<ProviderName, OAuthClient>>

export class OAuthConfig extends Context.Service<OAuthConfig, OAuthClients>()("OAuthConfig") {}

export const clientOf = (name: ProviderName) =>
	Effect.gen(function* () {
		const clients = yield* OAuthConfig
		return yield* Effect.fromNullishOr(clients[name])
	}).pipe(Effect.orDie)

const REQUEST_TIMEOUT = "10 seconds"

const retryUnavailable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
	effect.pipe(
		Effect.retry({
			times: 2,
			schedule: Schedule.spaced("200 millis"),
			while: Predicate.isTagged("ProviderUnavailable"),
		}),
	)

export const newOAuthState = Effect.gen(function* () {
	const random = yield* SecureRandom.SecureRandom
	const digest = yield* Digest.Digest
	const state = Base64Url.encode(yield* random.randomBytes(32))
	const verifier = Base64Url.encode(yield* random.randomBytes(32))
	const challenge = Base64Url.encode(
		yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier)),
	)
	return { state, verifier, challenge }
})

export const authorizeUrl = (
	provider: OAuthProvider,
	client: OAuthClient,
	pkce: { readonly state: string; readonly challenge: string },
) => {
	const url = new URL(provider.authorizeUrl)
	url.search = new URLSearchParams({
		client_id: client.clientId,
		redirect_uri: client.redirectUri,
		response_type: "code",
		scope: provider.scope,
		state: pkce.state,
		code_challenge: pkce.challenge,
		code_challenge_method: "S256",
	}).toString()
	return url.toString()
}

export const verifyCallback = (
	provider: ProviderName,
	query: CallbackQuery,
	saved: StateCookie,
) => {
	if ("error" in query) {
		return Effect.fail(new OAuthFailed({ step: "denied" }))
	}
	if (saved.provider !== provider || saved.state !== query.state) {
		return Effect.fail(new OAuthFailed({ step: "state_mismatch" }))
	}
	return Effect.succeed({ code: query.code, verifier: saved.verifier })
}

export const requestJson = <S extends Schema.Constraint>(
	request: HttpClientRequest.HttpClientRequest,
	schema: S,
) =>
	Effect.gen(function* () {
		const http = yield* HttpClient.HttpClient
		const response = yield* http.execute(request)
		if (response.status >= 500 || response.status === 429) {
			return yield* new ProviderUnavailable({
				message: `${request.url} answered ${response.status}`,
			})
		}
		return yield* HttpClientResponse.schemaBodyJson(schema)(response)
	}).pipe(
		Effect.timeoutOrElse({
			duration: REQUEST_TIMEOUT,
			orElse: () =>
				Effect.fail(
					new ProviderUnavailable({
						message: `${request.url} did not answer in ${REQUEST_TIMEOUT}`,
					}),
				),
		}),
		Effect.catchTags({
			HttpClientError: (error) =>
				Predicate.isTagged(error.reason, "TransportError")
					? Effect.fail(new ProviderUnavailable({ message: error.message }))
					: Effect.fail(new OAuthFailed({ step: "profile" })),
			SchemaError: () => Effect.fail(new OAuthFailed({ step: "profile" })),
		}),
	)

export const exchangeCode = Effect.fn("oauth.exchangeCode")(function* (
	provider: OAuthProvider,
	code: string,
	verifier: string,
) {
	const client = yield* clientOf(provider.name)
	const request = HttpClientRequest.post(provider.tokenUrl).pipe(
		HttpClientRequest.acceptJson,
		HttpClientRequest.bodyUrlParams({
			grant_type: "authorization_code",
			client_id: client.clientId,
			client_secret: Redacted.value(client.clientSecret),
			code,
			code_verifier: verifier,
			redirect_uri: client.redirectUri,
		}),
	)
	const token = yield* requestJson(request, TokenResponse)
	if ("error" in token) {
		return yield* new OAuthFailed({ step: "token_exchange" })
	}
	return token.access_token
}, retryUnavailable)

export const fetchIdentity = Effect.fn("oauth.fetchIdentity")(
	(provider: OAuthProvider, accessToken: string) => provider.fetchIdentity(accessToken),
	retryUnavailable,
)

const AccountRow = Schema.Struct({ user_id: UserId, username: Schema.NullOr(Schema.String) })

/** Accounts are matched by provider id, never by email. */
export const findOrCreateUser = Effect.fn("oauth.findOrCreateUser")(function* (
	provider: ProviderName,
	identity: Identity,
	signedIn: Option.Option<UserId>,
) {
	const db = yield* Db
	const found = yield* firstRow(
		AccountRow,
		yield* db.query(
			"SELECT a.user_id, u.username FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.provider = ? AND a.provider_user_id = ?",
			[provider, identity.providerUserId],
		),
	)
	if (found !== undefined) {
		if (found.username === null) {
			yield* fillUsername(found.user_id, localPart(identity.email))
		}
		return found.user_id
	}
	const now = yield* Clock.currentTimeMillis
	const insertAccount = (userId: UserId) => ({
		sql: "INSERT INTO accounts (provider, provider_user_id, user_id, email, created_at) VALUES (?, ?, ?, ?, ?)",
		params: [provider, identity.providerUserId, userId, identity.email, now],
	})
	if (Option.isSome(signedIn)) {
		yield* db.batch([insertAccount(signedIn.value)])
		return signedIn.value
	}
	const userId = yield* newUserId
	yield* insertUserWithUsername(localPart(identity.email), (username) => [
		{
			sql: "INSERT INTO users (id, display_name, avatar_url, username, created_at) VALUES (?, ?, ?, ?, ?)",
			params: [userId, identity.displayName, identity.avatarUrl, username, now],
		},
		insertAccount(userId),
	])
	return userId
})

/** D1 retries happen here, not around the code exchange, which a provider accepts only once. */
export const signIn = Effect.fn("oauth.signIn")(
	function* (provider: ProviderName, identity: Identity, signedIn: Option.Option<UserId>) {
		const userId = yield* findOrCreateUser(provider, identity, signedIn)
		return { userId, token: yield* createSession(userId) }
	},
	(effect) => effect.pipe(Effect.retry({ times: 2, while: Predicate.isTagged("D1Failed") })),
)

/** A failure is only logged: the User object loads the profile from D1 when it has none. */
export const copyProfile = Effect.fn("oauth.copyProfile")(
	function* (userId: UserId) {
		const profile = yield* loadProfile(userId)
		yield* UserNs.use((users) => users.setProfile(userId, profile).pipe(retryRpc))
	},
	(effect) =>
		effect.pipe(
			Effect.catchTags({
				D1Failed: (error) => Effect.logWarning("copyProfile", error),
				RpcFailed: (error) => Effect.logWarning("copyProfile", error),
				// `signIn` just made the user, so a missing row is a bug.
				NotSignedIn: (error) => Effect.die(error),
			}),
		),
)
