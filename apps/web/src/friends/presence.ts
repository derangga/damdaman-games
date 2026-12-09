import type { Api } from "@damdaman/protocol"

/** "Friends and presence": how often the Friends screen and the lobby panel fetch the list again while they are on screen. */
export const POLL_MS = 20_000

/** The panel in the lobby lists this many friends at most. */
export const PANEL_LIMIT = 5

/** Two fetches closer than this are one: coming back to a tab fires `focus` and `visibilitychange` together. */
const MIN_GAP_MS = 1000

const RANK: Record<Api.Presence, number> = { online: 0, in_match: 1, offline: 2 }

/** Online first, then in a match, then offline. The sort is stable, so friends of one kind keep the server's order (by name). */
export const sortByPresence = <T extends { readonly presence: Api.Presence }>(
	friends: ReadonlyArray<T>,
): Array<T> => [...friends].sort((a, b) => RANK[a.presence] - RANK[b.presence])

/** The friends the lobby panel shows: the first `limit` who are online or in a match, online first. */
export const onlineForPanel = <T extends { readonly presence: Api.Presence }>(
	friends: ReadonlyArray<T>,
	limit: number = PANEL_LIMIT,
): Array<T> =>
	sortByPresence(friends.filter((friend) => friend.presence !== "offline")).slice(0, limit)

/** What the poll needs from the page. A test passes a fake. */
export type PollEnv = {
	readonly now: () => number
	readonly visible: () => boolean
	readonly every: (run: () => void, ms: number) => () => void
	readonly listen: (event: "focus" | "visibilitychange", run: () => void) => () => void
}

export const browserPollEnv: PollEnv = {
	now: () => Date.now(),
	visible: () => document.visibilityState === "visible",
	every: (run, ms) => {
		const timer = setInterval(run, ms)
		return () => clearInterval(timer)
	},
	listen: (event, run) => {
		const target = event === "focus" ? window : document
		target.addEventListener(event, run)
		return () => target.removeEventListener(event, run)
	},
}

/**
 * Pull, not push ("Friends and presence"): calls `load` every `POLL_MS` while the page is visible, and when the window
 * gets focus or the tab becomes visible again. A hidden tab does not poll. Returns the function that stops it.
 */
export const startPoll = (load: () => void, env: PollEnv = browserPollEnv): (() => void) => {
	// Starts at the mount, which the caller fetches for itself.
	let last = env.now()
	const fetchIf = (allowed: () => boolean) => () => {
		const now = env.now()
		if (allowed() && now - last >= MIN_GAP_MS) {
			last = now
			load()
		}
	}
	const stops = [
		env.every(fetchIf(env.visible), POLL_MS),
		env.listen(
			"focus",
			fetchIf(() => true),
		),
		env.listen("visibilitychange", fetchIf(env.visible)),
	]
	return () => stops.forEach((stop) => stop())
}
