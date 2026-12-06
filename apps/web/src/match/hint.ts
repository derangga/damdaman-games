import { pointId } from "@damdaman/engine"
import type { RulesConfig, Seat } from "@damdaman/engine"

/** What the player's side is and where a stone becomes a king. A is the ring (white) side, B the red side. */
export const rulesHint = (seat: Seat, opponent: string, rules: RulesConfig): string => {
	const play = `You play the ${seat === "A" ? "ring" : "red"} stones from the bottom.`
	if (rules.king === "none") {
		return `${play} No stone becomes a king in this match.`
	}
	return rules.promotionTarget === "apex"
		? `${play} A stone that reaches the far tip of ${opponent}'s triangle, point ${pointId(2, seat === "A" ? 8 : 0)}, becomes a king.`
		: `${play} A stone that reaches any point on ${opponent}'s back row becomes a king.`
}
