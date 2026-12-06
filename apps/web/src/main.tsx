import { RegistryProvider } from "@effect/atom-react"
import "@fontsource-variable/fredoka"
import { createRoot } from "react-dom/client"
import { App } from "./app/App"
import "./tokens.css"

const root = document.getElementById("root")
if (!root) {
	throw new Error("index.html has no #root element")
}

createRoot(root).render(
	<RegistryProvider>
		<App />
	</RegistryProvider>,
)
