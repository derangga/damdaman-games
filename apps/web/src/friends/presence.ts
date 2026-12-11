import type { Api } from "@damdaman/protocol"

export const POLL_MS = 20_000

export const PANEL_LIMIT = 5

/** Coming back to a tab fires `focus` and `visibilitychange` together. */
const MIN_GAP_MS = 1000

const RANK: Record<Api.Presence, number> = { online: 0, in_match: 1, offline: 2 }

/** The sort is stable, so friends of one kind keep the server's order (by name). */
export const sortByPresence = <T extends { readonly presence: Api.Presence }>(
	friends: ReadonlyArray<T>,
): Array<T> => [...friends].sort((a, b) => RANK[a.presence] - RANK[b.presence])

export const onlineForPanel = <T extends { readonly presence: Api.Presence }>(
	friends: ReadonlyArray<T>,
	limit: number = PANEL_LIMIT,
): Array<T> =>
	sortByPresence(friends.filter((friend) => friend.presence !== "offline")).slice(0, limit)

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
