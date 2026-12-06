import type { OAuthProvider } from "../domain/oauth.ts"
import { github } from "./github.ts"

/** One entry for each provider: a new provider adds its module in `src/oauth` and a line here. */
export const providers: ReadonlyArray<OAuthProvider> = [github]
