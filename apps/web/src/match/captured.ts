import type { GameState, Seat } from "@damdaman/engine"

const other = (seat: Seat): Seat => (seat === "A" ? "B" : "A")

/** Stones a seat has on the board. */
export const stonesLeft = (game: GameState, seat: Seat) =>
	[...game.board.values()].filter((stone) => stone.seat === seat).length

/** Stones the seat has taken: what the other seat started with, minus what it still has. Captures and DAM claims both count. */
export const capturedBy = (game: GameState, seat: Seat) =>
	game.rules.mode - stonesLeft(game, other(seat))
