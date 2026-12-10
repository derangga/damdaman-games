import { m } from "../paraglide/messages.js"
import type { Route } from "./router"

/** The shell's four destinations. The design shows nothing else in navigation. `label` is a message: call it. */
export const tabs = [
	{ id: "play", to: "lobby", label: m.nav_play },
	{ id: "friends", to: "friends", label: m.nav_friends },
	{ id: "history", to: "history", label: m.nav_history },
	{ id: "settings", to: "settings", label: m.nav_settings },
] as const

export type Tab = (typeof tabs)[number]["id"]

/** The tab a route belongs to. Match setup counts as Play. Landing, the match and the tutorial have no shell, so no tab. */
export const currentTab = (route: Route): Tab | null => {
	switch (route) {
		case "lobby":
		case "setup":
			return "play"
		case "friends":
			return "friends"
		case "history":
			return "history"
		case "settings":
		case "settingsAccount":
		case "settingsBoard":
		case "settingsSound":
			return "settings"
		default:
			return null
	}
}
