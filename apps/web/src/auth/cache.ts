import type { Username } from "@damdaman/protocol"
import type { Me } from "./api"

let held: Me | null = null
let edits = 0

export const meCache = {
	get: (): Me | null => held,
	save: (me: Me) => {
		held = me
	},
	rename: (username: Username) => {
		edits++
		if (held !== null) {
			held = { ...held, username }
		}
	},
	markRated: () => {
		edits++
		if (held !== null) {
			held = { ...held, rated: true }
		}
	},
	/** A fetch sent before the latest edit may carry the old username or `rated`. */
	edits: () => edits,
	clear: () => {
		held = null
	},
}
