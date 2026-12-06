import { useEffect, useState } from "react"

/** Date.now(), refreshed every second. Counts from the clock, so a throttled tab catches up at once. */
export const useNow = (): number => {
	const [now, setNow] = useState(() => Date.now())
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000)
		return () => clearInterval(timer)
	}, [])
	return now
}
