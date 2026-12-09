import { CLOCK } from "@damdaman/protocol"
import type { Seat } from "@damdaman/protocol"
import { createEffect, createMemo, createSignal } from "solid-js"
import type { Accessor } from "solid-js"
import type { MatchView } from "./types"

/** The starting bank: a full ring. A bank that grew past it stays full. */
export const BANK_MS = CLOCK.bankSeconds * 1000
const WARN_MS = 10_000

/** What a ring shows with `leftMs` on the clock, out of `fullMs`. It warns for the last `warnMs`. */
export const reading = (leftMs: number, fullMs = BANK_MS, warnMs = WARN_MS) => {
	const left = Math.max(0, leftMs)
	return {
		seconds: Math.ceil(left / 1000),
		fraction: Math.min(1, left / fullMs), // 1 is a full ring
		warning: left > 0 && left <= warnMs,
	}
}

/** `m:ss`, the way the card writes a clock. */
export const clockText = (seconds: number) =>
	`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

/**
 * The Room's time now, from the view's `serverNow` and the time since this client first saw that value. A view that
 * keeps its `serverNow` (a presence) keeps counting. Refreshes four times a second.
 */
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

/**
 * Each seat's clock at the Room's time `now`, or null while none runs: the match is not playing, or it is local play,
 * which has no deadline. The seat to move counts down to `turnDeadline`, and the other stands at its bank. The Room's
 * alarm decides: this is only for display.
 */
export const matchClocks = (view: MatchView | null, now: number) => {
	if (view?.status !== "playing" || !Number.isFinite(view.turnDeadline)) {
		return null
	}
	const left = (seat: Seat) =>
		seat === view.game.turn ? view.turnDeadline - now : view.banks[seat]
	return { A: reading(left("A")), B: reading(left("B")) }
}
