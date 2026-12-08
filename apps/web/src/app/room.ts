import { Atom } from "effect/reactivity"
import { useCallback } from "react"
import { useNavigate } from "./router"

/** The room of the match the player is in, kept so the lobby can offer a way back. Null when unknown. */
export const lastRoomAtom = Atom.keepAlive(Atom.make<string | null>(null))

/** Goes to a room's match screen. The router matches paths only, so the room goes in the URL by hand. */
export const useOpenMatch = () => {
	const navigate = useNavigate()
	return useCallback(
		(roomId: string) => {
			window.history.pushState(null, "", `/match?room=${roomId}`)
			navigate("match")
		},
		[navigate],
	)
}

/** Starts a game against the computer: the match screen with `?vs=computer`. It never reaches the Worker. */
export const useOpenComputer = () => {
	const navigate = useNavigate()
	return useCallback(() => {
		window.history.pushState(null, "", "/match?vs=computer")
		navigate("match")
	}, [navigate])
}
