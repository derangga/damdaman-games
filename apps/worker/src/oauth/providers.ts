import type { OAuthProvider } from "../domain/oauth.ts"
import { github } from "./github.ts"
import { google } from "./google.ts"

/**
 * One entry for each provider. A new provider adds its module in `src/oauth` and a line here, its name to
 * `ProviderName` in `domain/oauth.ts`, and its id and secret to `OAuthEnv` and `oauthClients` in `config.ts`.
 */
export const providers: ReadonlyArray<OAuthProvider> = [github, google]
