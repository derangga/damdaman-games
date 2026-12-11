import type { GameState, Seat } from "@damdaman/engine"

const other = (seat: Seat): Seat => (seat === "A" ? "B" : "A")

export const stonesLeft = (game: GameState, seat: Seat) =>
	[...game.board.values()].filter((stone) => stone.seat === seat).length

export const capturedBy = (game: GameState, seat: Seat) =>
	game.rules.mode - stonesLeft(game, other(seat))
