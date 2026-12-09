import { describe, expect, test } from "bun:test"
import type { Api } from "@damdaman/protocol"
import {
	onlineForPanel,
	PANEL_LIMIT,
	POLL_MS,
	sortByPresence,
	startPoll,
} from "../src/friends/presence"
import type { PollEnv } from "../src/friends/presence"

const friend = (name: string, presence: Api.Presence) => ({ name, presence })
const names = (friends: ReadonlyArray<{ name: string }>) => friends.map((one) => one.name)

describe("sortByPresence", () => {
	test("online, then in a match, then offline, and ties keep the server's order", () => {
		const sorted = sortByPresence([
			friend("amy", "offline"),
			friend("bo", "in_match"),
			friend("cy", "online"),
			friend("di", "offline"),
			friend("ed", "online"),
			friend("fi", "in_match"),
		])
		expect(names(sorted)).toEqual(["cy", "ed", "bo", "fi", "amy", "di"])
	})

	test("leaves its input alone", () => {
		const input = [friend("a", "offline"), friend("b", "online")]
		sortByPresence(input)
		expect(names(input)).toEqual(["a", "b"])
	})
})

describe("onlineForPanel", () => {
	test("drops the offline, puts online first, and keeps the first five", () => {
		const many = [
			friend("off", "offline"),
			friend("m1", "in_match"),
			...Array.from({ length: 6 }, (_, i) => friend(`on${i}`, "online")),
		]
		expect(PANEL_LIMIT).toBe(5)
		expect(names(onlineForPanel(many))).toEqual(["on0", "on1", "on2", "on3", "on4"])
		expect(names(onlineForPanel([friend("off", "offline"), friend("m", "in_match")]))).toEqual([
			"m",
		])
	})

	test("nobody online is an empty list", () => {
		expect(onlineForPanel([friend("a", "offline")])).toEqual([])
		expect(onlineForPanel([])).toEqual([])
	})
})

/** A page whose clock, interval and events a test moves by hand. */
const fakePage = () => {
	let now = 1_000_000
	let visible = true
	const ticks = new Set<() => void>()
	const listeners = new Map<string, Set<() => void>>()
	const periods: Array<number> = []
	const env: PollEnv = {
		now: () => now,
		visible: () => visible,
		every: (run, ms) => {
			periods.push(ms)
			ticks.add(run)
			return () => ticks.delete(run)
		},
		listen: (event, run) => {
			const set = listeners.get(event) ?? new Set()
			listeners.set(event, set)
			set.add(run)
			return () => set.delete(run)
		},
	}
	return {
		env,
		periods,
		advance: (ms: number) => {
			now += ms
		},
		tick: () => ticks.forEach((run) => run()),
		fire: (event: string) => listeners.get(event)?.forEach((run) => run()),
		hide: () => {
			visible = false
		},
		show: () => {
			visible = true
		},
		active: () => ticks.size + [...listeners.values()].reduce((n, set) => n + set.size, 0),
	}
}

describe("startPoll", () => {
	test("polls every 20 seconds", () => {
		const page = fakePage()
		let loads = 0
		startPoll(() => loads++, page.env)
		expect(page.periods).toEqual([POLL_MS])
		expect(POLL_MS).toBe(20_000)
		page.advance(POLL_MS)
		page.tick()
		page.advance(POLL_MS)
		page.tick()
		expect(loads).toBe(2)
	})

	test("a hidden tab does not poll, and fetches when it is shown again", () => {
		const page = fakePage()
		let loads = 0
		startPoll(() => loads++, page.env)
		page.hide()
		page.advance(POLL_MS)
		page.tick()
		page.fire("visibilitychange")
		expect(loads).toBe(0)
		page.show()
		page.fire("visibilitychange")
		expect(loads).toBe(1)
	})

	test("focus fetches, and focus with visibilitychange together is one fetch", () => {
		const page = fakePage()
		let loads = 0
		startPoll(() => loads++, page.env)
		page.advance(5000)
		page.fire("focus")
		page.fire("visibilitychange")
		expect(loads).toBe(1)
		page.advance(5000)
		page.fire("focus")
		expect(loads).toBe(2)
	})

	test("stopping removes the timer and the listeners", () => {
		const page = fakePage()
		const stop = startPoll(() => {}, page.env)
		expect(page.active()).toBe(3)
		stop()
		expect(page.active()).toBe(0)
	})
})
