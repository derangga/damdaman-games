import { RegistryContext } from "@effect/atom-react"
import { Option, Schema } from "effect"
import { Atom } from "effect/reactivity"
import type { AtomRegistry } from "effect/reactivity"
import { useCallback, useContext, useEffect } from "react"
import { flushSync } from "react-dom"
import { m } from "../paraglide/messages.js"
import { changeScreen } from "./screen-motion"

export const screens = {
	landing: { path: "/", title: () => "Dam-daman" },
	lobby: { path: "/lobby", title: m.title_lobby },
	setup: { path: "/setup", title: m.title_setup },
	match: { path: "/match", title: m.title_match },
	tutorial: { path: "/tutorial", title: m.title_tutorial },
	friends: { path: "/friends", title: m.nav_friends },
	history: { path: "/history", title: m.nav_history },
	settings: { path: "/settings", title: m.nav_settings },
	rules: { path: "/rules", title: m.title_rules },
	privacy: { path: "/privacy", title: m.title_privacy },
} as const

export type Route = keyof typeof screens

// Object.keys widens to string. `screens` is a literal object, so its keys are exactly the routes.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion
export const routes = Object.keys(screens) as Array<Route>

// An unknown path shows the landing screen.
const routeOf = (path: string): Route =>
	routes.find((route) => screens[route].path === path) ?? "landing"

/**
 * Saved with each history entry that the app makes. `from` is the screen of the entry before it, so a screen can tell
 * that Back leads to another screen of this app, and which one. It is null when the app replaced an entry it did not
 * make, such as the page opened cold. It lives in `history.state`, so a reload keeps it.
 */
const EntryState = Schema.Struct({
	app: Schema.Literal("damdaman"),
	from: Schema.NullOr(Schema.Literals(routes)),
})
type EntryState = typeof EntryState.Type

const decodeEntry = Schema.decodeUnknownOption(EntryState)

/** The state of the current entry, or null for a page opened from a link or a typed address. */
const entryState = (): EntryState | null => Option.getOrNull(decodeEntry(window.history.state))

/** Whether the page before this one belongs to the app. A page opened from a link or a typed address is not. */
export const cameFromApp = () => entryState() !== null

/**
 * Makes the history entry for `url`. A push remembers the screen it left. A replace keeps what the entry it takes the
 * place of remembered, because the entry before it is still the same.
 */
export const writeEntry = (url: string, replace: boolean) => {
	const current = entryState()
	const state: EntryState = {
		app: "damdaman",
		from: replace ? (current?.from ?? null) : routeOf(window.location.pathname),
	}
	window.history[replace ? "replaceState" : "pushState"](state, "", url)
}

export const routeAtom = Atom.make<Route>(routeOf(window.location.pathname))

/**
 * Sets the route from the address, which is always the newest screen. A transition that was skipped runs its update
 * late, so the route it was started for may be old by then.
 */
const syncRouteToAddress = (registry: AtomRegistry.AtomRegistry) => () =>
	registry.set(routeAtom, routeOf(window.location.pathname))

/**
 * Where the player left each screen, so Back and Forward return to the same spot.
 * shortcut: one spot per screen, not per history entry; key it by entry if a screen can appear twice in one history.
 */
const scrollByPath = new Map<string, number>()

/** Keeps routeAtom in step with the browser's back and forward buttons. */
export const useRouteSync = () => {
	const registry = useContext(RegistryContext)
	useEffect(() => {
		// The app puts the page back itself. The browser would scroll the old screen before the transition captures it,
		// so the old page would jump before it fades. A reload still gets the browser's own restore.
		window.history.scrollRestoration = "manual"
		const onPageHide = () => {
			window.history.scrollRestoration = "auto"
		}
		const onPopState = (event: PopStateEvent) => {
			scrollByPath.set(screens[registry.get(routeAtom)].path, window.scrollY)
			const show = syncRouteToAddress(registry)
			const update = () => {
				// Committed first, so the spot exists on the new screen before it scrolls there.
				flushSync(show)
				window.scrollTo(0, scrollByPath.get(window.location.pathname) ?? 0)
			}
			// A swipe back on iOS already slid the page across. A second animation would play it twice.
			if (event.hasUAVisualTransition) {
				update()
				return
			}
			changeScreen(registry.get(routeAtom), routeOf(window.location.pathname), update)
		}
		window.addEventListener("popstate", onPopState)
		window.addEventListener("pagehide", onPageHide)
		return () => {
			window.removeEventListener("popstate", onPopState)
			window.removeEventListener("pagehide", onPageHide)
		}
	}, [registry])
}

export const useNavigate = () => {
	const registry = useContext(RegistryContext)
	return useCallback(
		(route: Route, options?: { replace?: boolean; search?: string }) => {
			const url = screens[route].path + (options?.search ?? "")
			const moved = url !== window.location.pathname + window.location.search
			if (moved) {
				scrollByPath.set(window.location.pathname, window.scrollY)
				// `replace` keeps Back from returning to a screen the player was sent away from.
				writeEntry(url, options?.replace === true)
			}
			const show = syncRouteToAddress(registry)
			changeScreen(registry.get(routeAtom), route, () => {
				// A new screen starts at the top, not at the scroll position of the one the player left. Scrolled after the old
				// screen is captured, so the old page fades out where the player left it instead of jumping to its top first.
				if (moved) {
					window.scrollTo(0, 0)
				}
				show()
			})
		},
		[registry],
	)
}

/**
 * Leaves a match or the tutorial for the lobby, so Back never returns to the game that was left. When the entry
 * before it is the lobby, that entry is the way out. Otherwise (a page opened cold, or Setup or History before it) the
 * game's entry becomes the lobby: a Back would then show the screen before, never the game.
 */
export const useLeaveToLobby = () => {
	const navigate = useNavigate()
	return useCallback(() => {
		if (entryState()?.from === "lobby") {
			window.history.back()
		} else {
			navigate("lobby", { replace: true })
		}
	}, [navigate])
}
