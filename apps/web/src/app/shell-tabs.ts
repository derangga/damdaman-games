import { m } from "../paraglide/messages.js"
import type { Route } from "./router"

export const tabs = [
	{ id: "play", to: "lobby", label: m.nav_play },
	{ id: "friends", to: "friends", label: m.nav_friends },
	{ id: "history", to: "history", label: m.nav_history },
	{ id: "settings", to: "settings", label: m.nav_settings },
] as const

export type Tab = (typeof tabs)[number]["id"]

export const tabsFor = (guest: boolean) =>
	guest ? tabs.filter((tab) => tab.id === "play" || tab.id === "settings") : tabs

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
