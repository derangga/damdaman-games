import { Atom } from "effect/reactivity"
import { useCallback } from "react"
import type { Level } from "../match/bot"
import { useNavigate } from "./router"

/** The room of the match the player is in, kept so the lobby can offer a way back. Null when unknown. */
export const lastRoomAtom = Atom.keepAlive(Atom.make<string | null>(null))

/**
 * Goes to a room's match screen. The router matches paths only, so the room goes in the search by hand. A match found
 * during another game or the tutorial takes that entry's place, so Back never reopens the game the player left.
 */
export const useOpenMatch = () => {
	const navigate = useNavigate()
	return useCallback(
		(roomId: string) =>
			navigate("match", {
				search: `?room=${roomId}`,
				replace: ["/match", "/tutorial"].includes(window.location.pathname),
			}),
		[navigate],
	)
}

/**
 * Starts a game against the computer at `level`: the match screen with `?vs=computer&level=`. It never reaches the
 * Worker. `replace` takes the place of the current entry, for the tutorial, which Back must not return to.
 */
export const useOpenComputer = () => {
	const navigate = useNavigate()
	return useCallback(
		(level: Level, options?: { replace?: boolean }) =>
			navigate("match", { search: `?vs=computer&level=${level}`, replace: options?.replace }),
		[navigate],
	)
}
