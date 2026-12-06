import { useEffect, useState } from "react"
import type { MatchView } from "./types"

export const TURN_MS = 30_000
const WARN_MS = 5000

/** What the card shows `elapsedMs` into a turn. The clock stops at 0: local play has no deadline. */
export const reading = (elapsedMs: number, limitMs = TURN_MS) => {
	const left = Math.min(limitMs, Math.max(0, limitMs - elapsedMs))
	return {
		seconds: Math.ceil(left / 1000),
		fraction: left / limitMs, // 1 is a full ring
		warning: left > 0 && left <= WARN_MS, // the last 5 seconds
	}
}

/** The turn the clock runs for, or null while it stands still: the match is not playing, or the board is still animating. */
export const clockTurn = (view: MatchView | null, animating: boolean) =>
	view?.status === "playing" && !animating ? view.game.ply : null

/**
 * A 30 s clock for the settled view. It stands at a full ring while the board animates, then starts from 30 s,
 * so the next player does not lose the animation's time. Runs on `requestAnimationFrame`.
 */
export const useMatchClock = (view: MatchView | null, animating: boolean) => {
	// Each reading carries its turn, so a reading from the turn before counts as 0 elapsed.
	const [last, setLast] = useState({ turn: -1, elapsed: 0 })
	const turn = clockTurn(view, animating)
	useEffect(() => {
		if (turn === null) {
			return
		}
		const start = performance.now()
		let frame = 0
		const tick = (now: number) => {
			setLast({ turn, elapsed: now - start })
			if (now - start < TURN_MS) {
				frame = requestAnimationFrame(tick)
			}
		}
		frame = requestAnimationFrame(tick)
		return () => {
			cancelAnimationFrame(frame)
			setLast({ turn: -1, elapsed: 0 }) // a DAM claim keeps the ply, so the next run must not see this one's time
		}
	}, [turn])
	return reading(last.turn === turn ? last.elapsed : 0)
}
