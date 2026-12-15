import type { Username } from "@damdaman/protocol"
import { createSignal, onSettled } from "solid-js"
import { fetchMe } from "./api"
import type { Me } from "./api"
import { meCache } from "./cache"

export const refreshMe = (onFresh: (me: Me) => void): (() => void) => {
	let live = true
	const editsAtSend = meCache.edits()
	void fetchMe()
		.catch(() => null)
		.then((fresh) => {
			// After an unmount the session may have ended, and a late answer must not refill the cleared cache.
			if (live && fresh !== null && meCache.edits() === editsAtSend) {
				meCache.save(fresh)
				onFresh(fresh)
			}
		})
	return () => {
		live = false
	}
}

/** A failed fetch keeps the cached player: `fetchMe` cannot tell offline from signed out. */
export const useMe = () => {
	const [me, setMe] = createSignal<Me | null>(meCache.get())
	onSettled(() => refreshMe(setMe))
	return {
		me,
		saveUsername: (username: Username) => {
			meCache.rename(username)
			setMe(meCache.get())
		},
		markRated: () => {
			meCache.markRated()
			setMe(meCache.get())
		},
	}
}
