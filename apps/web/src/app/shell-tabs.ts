import type { Route } from "./router"

/** The shell's three destinations. The design shows nothing else in navigation. */
export const tabs = [
	{ id: "play", to: "lobby", label: "Play" },
	{ id: "history", to: "history", label: "History" },
	{ id: "settings", to: "settings", label: "Settings" },
] as const

export type Tab = (typeof tabs)[number]["id"]

/** The tab a route belongs to. Match setup counts as Play. Landing and the match have no shell, so no tab. */
export const currentTab = (route: Route): Tab | null => {
	switch (route) {
		case "lobby":
		case "setup":
			return "play"
		case "history":
			return "history"
		case "settings":
			return "settings"
		default:
			return null
	}
}
