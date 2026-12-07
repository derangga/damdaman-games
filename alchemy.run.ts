import * as Alchemy from "alchemy"
import * as Command from "alchemy/Command"
import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import Worker from "./apps/worker/src/index.ts"

const webPort = 5173

// `bun run dev` and personal stages keep their state in `.alchemy`, so local work needs no Cloudflare account.
// `deploy:prod` sets ALCHEMY_STATE=cloudflare, so the laptop and CI read and write one store. A CI runner starts with an empty disk.
const state = process.env.ALCHEMY_STATE === "cloudflare" ? Cloudflare.state() : Alchemy.localState()

export default Alchemy.Stack(
	"Damdaman",
	{ providers: Cloudflare.providers(), state },
	Effect.gen(function* () {
		// `bun run dev:lan` sets DEV_LAN so a phone on the network can reach Vite.
		const lan = yield* Config.Boolean("DEV_LAN").pipe(Config.withDefault(false))
		const worker = yield* Worker
		// Cloudflare.Website.Vite spawns its dev server through `node`. Under Bun, which has
		// no Node here, that child breaks, so Vite runs as a plain dev command. It does not
		// run on a deployed stage. There the Worker serves `bun run build:web` from its `assets`.
		const web = yield* Command.Dev("Web", {
			command: `bun --bun vite --port ${webPort} --strictPort${lan ? " --host 0.0.0.0" : ""}`,
			cwd: "apps/web",
			port: webPort,
		})
		return { api: worker.url, web: web.url }
	}),
)
