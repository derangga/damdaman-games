import { flush } from "solid-js"
import type { Route } from "./router"

/** How a screen change moves, from docs/game/motion-and-sound.md (Screen changes). CSS reads it from `<html data-nav>`. */
export type ScreenMotion = "fade" | "forward" | "back" | "match"

/**
 * How deep each screen sits. Deeper rises in from below, shallower drops in from above, the same depth fades.
 * Rules and Privacy sit below every screen that links to them (Landing, Setup, Settings), so Back from them drops.
 */
const depth = {
	landing: 0,
	lobby: 1,
	friends: 1,
	history: 1,
	settings: 1,
	setup: 2,
	settingsAccount: 2,
	settingsBoard: 2,
	settingsSound: 2,
	tutorial: 2,
	match: 3,
	rules: 3,
	privacy: 3,
} as const satisfies Record<Route, number>

export const motionOf = (from: Route, to: Route): ScreenMotion => {
	// The tutorial is a board too, so it comes in the way the match does.
	if (to === "match" || to === "tutorial") {
		return "match"
	}
	if (depth[to] === depth[from]) {
		return "fade"
	}
	return depth[to] > depth[from] ? "forward" : "back"
}

/** The screens that fill the page, with no shell around them. Every other route is a shell route. */
export const standalone: ReadonlySet<Route> = new Set([
	"match",
	"tutorial",
	"landing",
	"rules",
	"privacy",
])

/**
 * A change from one shell screen to another gets no view transition, so the tab bar stays a live element: the browser
 * never takes a picture of it, or places it in the transition's own layer, while its indicator slides. Players on
 * Chrome for Android saw the bar jump and the indicator glitch on tab changes.
 */
export const staysInShell = (from: Route, to: Route) => !standalone.has(from) && !standalone.has(to)

/** The screen change playing now, if any. */
let playing: ViewTransition | undefined

/**
 * Runs `update`, which changes the screen, inside a view transition, so the browser animates from the old picture to
 * the new one. `flush` makes Solid write the DOM inside the callback, or the browser would capture the old screen twice.
 * A browser without view transitions changes the screen at once, and so does the way into the match: its board canvas
 * goes to a render worker as it mounts, and inside a view transition the worker drew its first board about 400 ms late,
 * so early taps on the board went nowhere. The match screen has its own entrance instead (match-screen.css).
 * Inside the shell the new page animates in by itself, from `<html data-enter>` (navigation.css).
 * A skipped transition still runs its `update`, possibly after a newer one, so `update` must set the newest screen.
 */
export const changeScreen = (from: Route, to: Route, update: () => void) => {
	const motion = motionOf(from, to)
	const inShell = staysInShell(from, to)
	if (motion === "match" || inShell) {
		// A transition still playing must not cover the board as it mounts, or the live tab bar.
		playing?.skipTransition()
	}
	const root = document.documentElement
	if (inShell && from !== to) {
		root.dataset.enter = motion
	} else {
		delete root.dataset.enter
	}
	if (from === to || motion === "match" || inShell || !("startViewTransition" in document)) {
		update()
		return
	}
	root.dataset.nav = motion
	playing = document.startViewTransition(() => flush(update))
	// A newer screen change skips this one and rejects `ready`. The screen still changes, and the newer one animates.
	playing.ready.catch(() => undefined)
}
