import { pointId } from "@damdaman/engine"
import type { RulesConfig, Seat } from "@damdaman/engine"
import { m } from "../paraglide/messages.js"

/** What the player's side is and where a stone becomes a king. A is the ring (white) side, B the red side. */
export const rulesHint = (seat: Seat, opponent: string, rules: RulesConfig): string => {
	const play = seat === "A" ? m.hint_side_ring() : m.hint_side_red()
	if (rules.king === "none") {
		return `${play} ${m.hint_no_kings()}`
	}
	return rules.promotionTarget === "apex"
		? `${play} ${m.hint_apex({ opponent, point: pointId(2, seat === "A" ? 8 : 0) })}`
		: `${play} ${m.hint_far_row({ opponent })}`
}
