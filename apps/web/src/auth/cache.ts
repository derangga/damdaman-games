import type { Username } from "@damdaman/protocol"
import type { Me } from "./api"

// The signed-in player, kept for this tab, so a screen shows the profile at once and refreshes it behind.
let held: Me | null = null
let renames = 0

export const meCache = {
	get: (): Me | null => held,
	save: (me: Me) => {
		held = me
	},
	/** Puts a username the server accepted into the cache, so the next screen does not show the old one. */
	rename: (username: Username) => {
		renames++
		if (held !== null) {
			held = { ...held, username }
		}
	},
	/** How many renames so far. A fetch sent before the latest one may carry the old username. */
	renames: () => renames,
	/** App calls it on every visit to the landing page, where every session ends. */
	clear: () => {
		held = null
	},
}
