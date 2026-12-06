import { DevPanel } from "./DevMatch"

/** Placeholder until the lobby is built. In local dev it holds the panel that starts a match by user id. */
export const Lobby = () => (
	<>
		<h1>Lobby</h1>
		{import.meta.env.DEV && <DevPanel />}
	</>
)
