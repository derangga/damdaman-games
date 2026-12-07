import type { MatchView } from "../match/types"
import { setupLabel } from "./lobby-messages"

/** The match length as `m:ss`. Null when the clocks disagree, so a wrong number never shows. */
const lengthOf = ({ startedAt, serverNow }: Pick<MatchView, "startedAt" | "serverNow">) => {
	const seconds = Math.round((serverNow - startedAt) / 1000)
	return seconds < 0 ? null : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/**
 * The line under the numbers: the preset, how many moves it took and how long it ran. `serverNow` of a finished
 * match is its end. A client that connects after the end reads the end as its own connection time, up to the
 * 15 s rematch window late.
 */
export const matchLine = (view: Pick<MatchView, "setup" | "game" | "startedAt" | "serverNow">) => {
	const length = lengthOf(view)
	return `${setupLabel(view.setup)} · ${view.game.ply} moves${length === null ? "" : ` · ${length}`}`
}
