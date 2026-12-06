import { ALCHEMY_DEV } from "alchemy"
import * as Config from "effect/Config"
import * as Option from "effect/Option"
import * as Redacted from "effect/Redacted"
import * as Schema from "effect/Schema"
import type { OAuthClients, ProviderName } from "./domain/oauth.ts"

/** A timer length: zero or less would end every turn at once. */
const seconds = (name: string) => Config.schema(Schema.Int.check(Schema.isGreaterThan(0)), name)

// Resolved in the Worker's init, so Alchemy binds each value. Deployed stages leave
// TURN_SECONDS, RECONNECT_SECONDS and DEV_AUTH unset and get these defaults.
// `localDev` is true only when the stack runs under `alchemy dev`. `.env` loads for every stage,
// so DEV_AUTH alone is not proof of local dev.
export const AppConfig = Config.all({
	devAuth: Config.Boolean("DEV_AUTH").pipe(Config.withDefault(false)),
	localDev: ALCHEMY_DEV,
	appOrigin: Config.String("APP_ORIGIN").pipe(Config.withDefault("http://localhost:5173")),
	sessionCookieSecure: Config.Boolean("SESSION_COOKIE_SECURE").pipe(Config.withDefault(true)),
	turnSeconds: seconds("TURN_SECONDS").pipe(Config.withDefault(30)),
	reconnectSeconds: seconds("RECONNECT_SECONDS").pipe(Config.withDefault(60)),
})

/**
 * The OAuth apps. Both values are optional: a stage with no GitHub app leaves them unset (or empty, as `.env.example`
 * does) and gets no GitHub routes. Read in the Worker's init, so Alchemy binds them as Worker secrets and they never
 * reach the client bundle.
 */
export const OAuthEnv = Config.all({
	githubClientId: Config.String("GITHUB_CLIENT_ID").pipe(Config.option),
	githubClientSecret: Config.Redacted("GITHUB_CLIENT_SECRET").pipe(Config.option),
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
	const { githubClientId, githubClientSecret } = env
	return Option.isSome(githubClientId) &&
		githubClientId.value !== "" &&
		Option.isSome(githubClientSecret) &&
		Redacted.value(githubClientSecret.value) !== ""
		? {
				github: {
					clientId: githubClientId.value,
					clientSecret: githubClientSecret.value,
					redirectUri: redirectUri("github"),
				},
			}
		: {}
}
