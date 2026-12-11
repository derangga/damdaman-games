import type { Seat } from "@damdaman/engine"
import type { MatchStats } from "@damdaman/protocol"

/** Must count the way the Room does, or a snapshot disagrees with the fold. */
export const bumpStats = (stats: MatchStats, key: keyof MatchStats, seat: Seat): MatchStats => ({
	...stats,
	[key]: { ...stats[key], [seat]: stats[key][seat] + 1 },
})
