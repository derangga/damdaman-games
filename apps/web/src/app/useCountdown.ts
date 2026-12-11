import { INVITE_ANSWER_MS } from "@damdaman/protocol"
import { createMemo, createSignal, onSettled } from "solid-js"
import type { Accessor } from "solid-js"
import type { Clock } from "../ui/TimerRing"

/** Reads the time left once, then counts on `performance.now()`, so a clock change does nothing. Mount per invite. */
export const useCountdown = (expiresAt: number): Accessor<Clock> => {
	const start = performance.now()
	const total = Math.min(INVITE_ANSWER_MS, Math.max(0, expiresAt - Date.now()))
	const [now, setNow] = createSignal(start)
	onSettled(() => {
		const timer = setInterval(() => setNow(performance.now()), 250)
		return () => clearInterval(timer)
	})
	return createMemo(() => {
		const left = Math.max(0, total - (now() - start))
		const seconds = Math.ceil(left / 1000)
		return { seconds, fraction: total === 0 ? 0 : left / total, warning: seconds <= 5 }
	})
}
