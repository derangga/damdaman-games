import type { Api, UserId } from "@damdaman/protocol"

/** The loaded lists beat the search's answer: they follow `friends:changed`, so they do not go stale. */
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
