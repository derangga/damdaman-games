import { ALCHEMY_DEV } from "alchemy"
import * as Config from "effect/Config"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import { CLOCK } from "@damdaman/protocol"
import type { OAuthClients, ProviderName } from "./domain/oauth.ts"

/** A timer length: zero or less would end every turn at once. */
const seconds = (name: string) => Config.schema(Schema.Int.check(Schema.isGreaterThan(0)), name)

// Resolved in the Worker's init, so Alchemy binds each value. Deployed stages leave
// the clock values, RECONNECT_SECONDS and DEV_AUTH unset and get these defaults.
// `localDev` is true only when the stack runs under `alchemy dev`. `.env` loads for every stage,
// so DEV_AUTH alone is not proof of local dev.
export const AppConfig = Config.all({
	devAuth: Config.Boolean("DEV_AUTH").pipe(Config.withDefault(false)),
	localDev: ALCHEMY_DEV,
	appOrigin: Config.String("APP_ORIGIN").pipe(Config.withDefault("http://localhost:5173")),
	sessionCookieSecure: Config.Boolean("SESSION_COOKIE_SECURE").pipe(Config.withDefault(true)),
	bankSeconds: seconds("BANK_SECONDS").pipe(Config.withDefault(CLOCK.bankSeconds)),
	incrementSeconds: Config.schema(
		Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
		"INCREMENT_SECONDS",
	).pipe(Config.withDefault(CLOCK.incrementSeconds)),
	afkCheckSeconds: seconds("AFK_CHECK_SECONDS").pipe(Config.withDefault(CLOCK.afkCheckSeconds)),
	afkAnswerSeconds: seconds("AFK_ANSWER_SECONDS").pipe(Config.withDefault(CLOCK.afkAnswerSeconds)),
	reconnectSeconds: seconds("RECONNECT_SECONDS").pipe(Config.withDefault(60)),
})

/**
 * The OAuth apps. Every value is optional: a stage with no app for a provider leaves its two values unset (or empty,
 * as `.env.example` does) and gets no routes for it. Read in the Worker's init, so Alchemy binds them as Worker
 * secrets and they never reach the client bundle.
 */
export const OAuthEnv = Config.all({
	githubClientId: Config.String("GITHUB_CLIENT_ID").pipe(Config.option),
	githubClientSecret: Config.Redacted("GITHUB_CLIENT_SECRET").pipe(Config.option),
	googleClientId: Config.String("GOOGLE_CLIENT_ID").pipe(Config.option),
	googleClientSecret: Config.Redacted("GOOGLE_CLIENT_SECRET").pipe(Config.option),
})

/**
 * One client for each provider that has both an id and a secret. The callback URL is on the first `APP_ORIGIN`
 * entry: Vite proxies `/auth` to the Worker locally, and the origin is the Worker's own when deployed.
 */
export const oauthClients = (
	appOrigin: string,
	env: Config.Success<typeof OAuthEnv>,
): OAuthClients => {
	const origin = (appOrigin.split(",")[0] ?? "").trim()
	const redirectUri = (provider: ProviderName) => `${origin}/auth/${provider}/callback`
	const client = (
		provider: ProviderName,
		id: Option.Option<string>,
		secret: Option.Option<Redacted.Redacted<string>>,
	): OAuthClients =>
		Option.isSome(id) &&
		id.value !== "" &&
		Option.isSome(secret) &&
		Redacted.value(secret.value) !== ""
			? {
					[provider]: {
						clientId: id.value,
						clientSecret: secret.value,
						redirectUri: redirectUri(provider),
					},
				}
			: {}
	return {
		...client("github", env.githubClientId, env.githubClientSecret),
		...client("google", env.googleClientId, env.googleClientSecret),
	}
}
