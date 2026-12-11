import { Atom } from "effect/reactivity"
import type { Level } from "../match/bot"
import { useNavigate } from "./router"

export const lastRoomAtom = Atom.keepAlive(Atom.make<string | null>(null))

/** A match found during another game replaces that entry, so Back never reopens the game that was left. */
export const useOpenMatch = () => {
	const navigate = useNavigate()
	return (roomId: string) =>
		navigate("match", {
			search: `?room=${roomId}`,
			replace: ["/match", "/tutorial"].includes(window.location.pathname),
		})
}

export const useOpenComputer = () => {
	const navigate = useNavigate()
	return (level: Level, options?: { replace?: boolean }) =>
		navigate("match", { search: `?vs=computer&level=${level}`, replace: options?.replace })
}
