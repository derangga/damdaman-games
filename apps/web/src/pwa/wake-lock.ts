import { createEffect, createMemo } from "solid-js"

/**
 * Keeps the screen on while `playing`. The browser drops the lock when the tab is hidden, so it is asked for
 * again when the tab is shown. No API, or a refused request (low battery, for example), is silent: the screen may sleep.
 */
export const useWakeLock = (playing: () => boolean) => {
	// A memo, so a new view that keeps `playing` does not drop and take the lock again.
	const wanted = createMemo(playing)
	createEffect(wanted, (on) => {
		if (!on || !("wakeLock" in navigator)) {
			return
		}
		let held: WakeLockSentinel | null = null
		let stopped = false
		const acquire = () => {
			// A hidden page cannot hold the lock, and `held` still counts until the browser reports it released.
			if (document.visibilityState !== "visible" || (held !== null && !held.released)) {
				return
			}
			navigator.wakeLock.request("screen").then(
				(sentinel) => {
					if (stopped || (held !== null && !held.released)) {
						void sentinel.release()
					} else {
						held = sentinel
					}
				},
				() => undefined,
			)
		}
		acquire()
		document.addEventListener("visibilitychange", acquire)
		return () => {
			stopped = true
			document.removeEventListener("visibilitychange", acquire)
			void held?.release()
		}
	})
}
