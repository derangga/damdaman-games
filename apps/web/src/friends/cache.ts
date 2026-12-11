import type { Api } from "@damdaman/protocol"

let held: Api.FriendsList | null = null

export const friendsCache = {
	get: (): Api.FriendsList | null => held,
	save: (list: Api.FriendsList) => {
		held = list
	},
	clear: () => {
		held = null
	},
}
