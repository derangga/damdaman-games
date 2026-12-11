import type { Username } from "@damdaman/protocol"
import type { Me } from "./api"

let held: Me | null = null
let renames = 0

export const meCache = {
	get: (): Me | null => held,
	save: (me: Me) => {
		held = me
	},
	rename: (username: Username) => {
		renames++
		if (held !== null) {
			held = { ...held, username }
		}
	},
	/** A fetch sent before the latest rename may carry the old username. */
	renames: () => renames,
	clear: () => {
		held = null
	},
}
