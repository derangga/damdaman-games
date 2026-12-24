import type { Title, Username } from "@damdaman/protocol"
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
	wear: (title: Title | null) => {
		edits++
		if (held !== null) {
			held = { ...held, title }
		}
	},
	/** A fetch sent before the latest edit may carry the old username, `rated` or title. */
	edits: () => edits,
	clear: () => {
		held = null
	},
}
