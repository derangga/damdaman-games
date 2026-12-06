import type { MatchView } from "../match/types"
import { setupLabel } from "./lobby-messages"

/**
 * The line under the numbers: the preset and how many moves it took. The client view carries no start time, so
 * the match length is not shown.
 */
export const matchLine = ({ setup, game }: Pick<MatchView, "setup" | "game">) =>
	`${setupLabel(setup)} · ${game.ply} moves`
