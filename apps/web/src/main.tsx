import { RegistryProvider } from "@effect/atom-react"
import "@fontsource-variable/fredoka"
import { createRoot } from "react-dom/client"
import { App } from "./app/App"
import { installAudioUnlock } from "./audio/engine"
import { AudioLevels } from "./audio/AudioLevels"
import { resolveLocale } from "./locale"
import * as paraglide from "./paraglide/runtime.js"
import { registerServiceWorker } from "./pwa/register"
import "./tokens.css"

const root = document.getElementById("root")
if (!root) {
	throw new Error("index.html has no #root element")
}

// index.html says `en`. The page language follows the chosen one, for screen readers and hyphenation.
document.documentElement.lang = resolveLocale(paraglide, () => localStorage)

installAudioUnlock()
// Dev has no worker: it would cache the files Vite rebuilds on every save.
if (import.meta.env.PROD) {
	registerServiceWorker()
}

createRoot(root).render(
	<RegistryProvider>
		<AudioLevels />
		<App />
	</RegistryProvider>,
)
