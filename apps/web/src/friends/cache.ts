import type { Api } from "@damdaman/protocol"

// The last friends list, kept for this tab, so the lobby panel and the Friends screen show it at once.
let held: Api.FriendsList | null = null

export const friendsCache = {
	get: (): Api.FriendsList | null => held,
	save: (list: Api.FriendsList) => {
		held = list
	},
	/** App calls it on every visit to the landing page, where every session ends. */
	clear: () => {
		held = null
	},
}
