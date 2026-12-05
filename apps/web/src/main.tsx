import { RegistryProvider } from "@effect/atom-react"
import "@fontsource-variable/fredoka"
import { createRoot } from "react-dom/client"
import { App } from "./app/App"
import "./tokens.css"

createRoot(document.getElementById("root")!).render(
	<RegistryProvider>
		<App />
	</RegistryProvider>,
)
