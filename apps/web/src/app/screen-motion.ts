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

/** The screen change playing now, if any. */
let playing: ViewTransition | undefined

/**
 * Runs `update`, which changes the screen, inside a view transition, so the browser animates from the old picture to
 * the new one. `flush` makes Solid write the DOM inside the callback, or the browser would capture the old screen twice.
 * A browser without view transitions changes the screen at once, and so does the way into the match: its board canvas
 * goes to a render worker as it mounts, and inside a view transition the worker drew its first board about 400 ms late,
 * so early taps on the board went nowhere. The match screen has its own entrance instead (match-screen.css).
 * A skipped transition still runs its `update`, possibly after a newer one, so `update` must set the newest screen.
 */
export const changeScreen = (from: Route, to: Route, update: () => void) => {
	const motion = motionOf(from, to)
	if (motion === "match") {
		// A match found just after the player left Setup: the board must not mount inside that transition either.
		playing?.skipTransition()
	}
	if (from === to || motion === "match" || !("startViewTransition" in document)) {
		update()
		return
	}
	document.documentElement.dataset.nav = motion
	playing = document.startViewTransition(() => flush(update))
	// A newer screen change skips this one and rejects `ready`. The screen still changes, and the newer one animates.
	playing.ready.catch(() => undefined)
}
