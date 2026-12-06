import { ALCHEMY_DEV } from "alchemy"
import * as Config from "effect/Config"
import * as Schema from "effect/Schema"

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
