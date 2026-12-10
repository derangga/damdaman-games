import type { Username } from "@damdaman/protocol"
import { createSignal, onSettled } from "solid-js"
import { fetchMe } from "./api"
import type { Me } from "./api"
import { meCache } from "./cache"

/**
 * The signed-in player: the last one seen at once, then a fresh copy on every mount. A failed fetch keeps what is
 * there, because `fetchMe` cannot tell offline from signed out, and a real sign-out clears the cache.
 */
export const useMe = () => {
	const [me, setMe] = createSignal<Me | null>(meCache.get())
	onSettled(() => {
		let live = true
		const renamesAtSend = meCache.renames()
		void fetchMe()
			.catch(() => null)
			.then((fresh) => {
				// After an unmount the session may have ended, and a late answer must not refill the cleared cache.
				if (live && fresh !== null && meCache.renames() === renamesAtSend) {
					meCache.save(fresh)
					setMe(fresh)
				}
			})
		return () => {
			live = false
		}
	})
	return {
		me,
		saveUsername: (username: Username) => {
			meCache.rename(username)
			setMe(meCache.get())
		},
	}
}
