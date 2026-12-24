import { CLOCK } from "@damdaman/protocol"
import type { Seat } from "@damdaman/protocol"
import { createEffect, createMemo, createSignal } from "solid-js"
import type { Accessor } from "solid-js"
import type { MatchView } from "./types"

export const BANK_MS = CLOCK.bankSeconds * 1000
const WARN_MS = 10_000

export const reading = (leftMs: number, fullMs = BANK_MS, warnMs = WARN_MS) => {
	const left = Math.max(0, leftMs)
	return {
		seconds: Math.ceil(left / 1000),
		fraction: Math.min(1, left / fullMs),
		warning: left > 0 && left <= warnMs,
	}
}

export const clockText = (seconds: number) =>
	`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

export const useServerNow = (view: () => MatchView | null): Accessor<number> => {
	// A memo, so a new view that keeps its `serverNow` does not restart the count.
	const serverNow = createMemo(() => view()?.serverNow ?? 0)
	// Each count carries its `serverNow`, so a count from the value before reads as 0 elapsed.
	const [elapsed, setElapsed] = createSignal({ serverNow: 0, ms: 0 })
	createEffect(serverNow, (now) => {
		const start = Date.now()
		const timer = setInterval(() => setElapsed({ serverNow: now, ms: Date.now() - start }), 250)
		return () => clearInterval(timer)
	})
	return () => serverNow() + (elapsed().serverNow === serverNow() ? elapsed().ms : 0)
}

/** Display only: the Room's alarm decides a timeout. */
export const matchClocks = (view: MatchView | null, now: number) => {
	if (view?.status !== "playing" || !Number.isFinite(view.turnDeadline)) {
		return null
	}
	const { turn, ply } = view.game
	const left = (seat: Seat) => {
		if (seat !== turn) {
			return view.banks[seat]
		}
		const running = view.turnDeadline - now
		// The first deadline also holds the opening scene's time, which is not on the clock.
		return ply === 0 ? Math.min(running, view.banks[seat]) : running
	}
	return { A: reading(left("A")), B: reading(left("B")) }
}
