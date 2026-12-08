import type { MatchView, Seat, UserId } from "@damdaman/protocol"
import type { Profile } from "../services/profiles.ts"
import type { RoomMeta, RoomState } from "../services/room-storage.ts"

/**
 * What one player sees of the match. `you` is the viewer's seat. `connected` says which seats have an open socket.
 * `turnDeadline` is 0 while no turn clock runs (the match is waiting or over), because the protocol has no null for it.
 * `clock` is what each seat has left at `now`, and when an unanswered still-there check ends the match.
 */
export const toMatchView = (
	meta: RoomMeta,
	state: RoomState,
	profiles: Readonly<Record<Seat, Profile>>,
	connected: Readonly<Record<Seat, boolean>>,
	you: Seat,
	now: number,
	clock: Pick<MatchView, "banks" | "afkDeadline">,
): MatchView => {
	const card = (seat: Seat) => ({
		userId: meta.seats[seat] satisfies UserId,
		...profiles[seat],
		connected: connected[seat],
	})
	return {
		seq: state.seq,
		roomId: meta.roomId,
		setup: meta.setup,
		seats: { A: card("A"), B: card("B") },
		you,
		game: state.game,
		turnDeadline: state.turnDeadline ?? 0,
		serverNow: now,
		...clock,
		drawOffer: state.drawOffer,
		status: meta.status,
		stats: state.stats,
		// shortcut: the room's creation, up to 30 s before the match starts, the same start the summary records; upgrade both together if the length must be exact.
		startedAt: meta.createdAt,
	}
}
