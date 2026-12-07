import type { Seat } from "@damdaman/engine"
import type { MatchStats } from "@damdaman/protocol"

/** One more king or DAM call for the seat. The Room counts the same way, so a snapshot agrees with the fold. */
export const bumpStats = (stats: MatchStats, key: keyof MatchStats, seat: Seat): MatchStats => ({
	...stats,
	[key]: { ...stats[key], [seat]: stats[key][seat] + 1 },
})
