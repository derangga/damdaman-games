import { INVITE_ANSWER_MS } from "@damdaman/protocol"
import { useEffect, useState } from "react"
import type { Clock } from "../ui/TimerRing"

/**
 * The ring of one invite. The time left is read once, when the component mounts (key it by the invite): the server's
 * `expiresAt` minus this device's clock. A gap between the two clocks can only shorten the ring, never stretch it past
 * 30 seconds. After that the ring runs on `performance.now()`, so a clock change while it runs does nothing.
 */
export const useCountdown = (expiresAt: number): Clock => {
	const [start] = useState(() => performance.now())
	const [total] = useState(() => Math.min(INVITE_ANSWER_MS, Math.max(0, expiresAt - Date.now())))
	const [now, setNow] = useState(start)
	useEffect(() => {
		const timer = setInterval(() => setNow(performance.now()), 250)
		return () => clearInterval(timer)
	}, [])
	const left = Math.max(0, total - (now - start))
	const seconds = Math.ceil(left / 1000)
	return { seconds, fraction: total === 0 ? 0 : left / total, warning: seconds <= 5 }
}
