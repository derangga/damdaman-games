import { RegistryProvider } from "@effect/atom-react"
import "@fontsource-variable/fredoka"
import { createRoot } from "react-dom/client"
import { App } from "./app/App"
import { installAudioUnlock } from "./audio/engine"
import { AudioLevels } from "./audio/AudioLevels"
import "./tokens.css"

const root = document.getElementById("root")
if (!root) {
	throw new Error("index.html has no #root element")
}

installAudioUnlock()

createRoot(root).render(
	<RegistryProvider>
		<AudioLevels />
		<App />
	</RegistryProvider>,
)
