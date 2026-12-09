import type { Api, UserId } from "@damdaman/protocol"

/**
 * How the player stands with `userId`. Once the lists are loaded they are the truth, and they follow `friends:changed`,
 * so a search card that was right a minute ago does not stay wrong. Until then the search's own answer is all there is.
 */
export const relationIn = (
	list: Api.FriendsList | null,
	userId: UserId,
	fallback: Api.Relation,
): Api.Relation => {
	if (list === null) {
		return fallback
	}
	const has = (cards: ReadonlyArray<Api.FriendCard>) => cards.some((card) => card.userId === userId)
	if (has(list.friends)) {
		return "friends"
	}
	if (has(list.incoming)) {
		return "incoming"
	}
	return has(list.outgoing) ? "outgoing" : "none"
}
