import type { MatchView } from "../match/types"
import { m } from "../paraglide/messages.js"
import { setupLabel } from "./lobby-messages"

/** Null when the clocks disagree, so a wrong number never shows. */
const lengthOf = ({ startedAt, serverNow }: Pick<MatchView, "startedAt" | "serverNow">) => {
	const seconds = Math.round((serverNow - startedAt) / 1000)
	return seconds < 0 ? null : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

/** A client that connects after the end reads its connection time as the end, up to 15 s late. */
export const matchLine = (view: Pick<MatchView, "setup" | "game" | "startedAt" | "serverNow">) => {
	const length = lengthOf(view)
	const parts = [setupLabel(view.setup), m.moves_count({ count: view.game.ply })]
	return (length === null ? parts : [...parts, length]).join(", ")
}
