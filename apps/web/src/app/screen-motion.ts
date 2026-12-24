import { flush } from "solid-js"
import type { Route } from "./router"

/** CSS reads it from `<html data-nav>`. */
export type ScreenMotion = "fade" | "forward" | "back" | "match"

/** Deeper screens rise in, shallower ones drop in, and the same depth fades. */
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
	settingsTitles: 2,
	tutorial: 2,
	match: 3,
	rules: 3,
	privacy: 3,
} as const satisfies Record<Route, number>

export const motionOf = (from: Route, to: Route): ScreenMotion => {
	if (to === "match" || to === "tutorial") {
		return "match"
	}
	if (depth[to] === depth[from]) {
		return "fade"
	}
	return depth[to] > depth[from] ? "forward" : "back"
}

export const standalone: ReadonlySet<Route> = new Set([
	"match",
	"tutorial",
	"landing",
	"rules",
	"privacy",
])

/** No view transition inside the shell, so the tab bar stays a live element while its indicator slides. */
export const staysInShell = (from: Route, to: Route) => !standalone.has(from) && !standalone.has(to)

let playing: ViewTransition | undefined

/**
 * `update` must flush the DOM and set the newest screen, because a skipped transition still runs it, possibly late.
 * The way into the match skips the transition: inside one, the render worker drew its first board about 400 ms late
 * and early taps went nowhere.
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
	// A newer screen change skips this one and rejects `ready`.
	playing.ready.catch(() => undefined)
}
