import { useAtomSet } from "@effect/atom-solid"
import { Option, Schema } from "effect"
import { Atom } from "effect/reactivity"
import type { Level } from "../match/bot"
import type { Scene } from "../match/opening"
import { Joined } from "../match/start"
import type { Found, Requeue } from "../match/start"
import { useNavigate } from "./router"

export const lastRoomAtom = Atom.keepAlive(Atom.make<string | null>(null))

export const foundAtom = Atom.keepAlive(Atom.make<Found | null>(null))

const JOINED_KEY = "damdaman.joined"
const decodeJoined = Schema.decodeUnknownOption(Schema.fromJsonString(Joined))
const readJoined = () => {
	try {
		return Option.getOrNull(decodeJoined(sessionStorage.getItem(JOINED_KEY)))
	} catch {
		return null
	}
}
/** In `sessionStorage`, so a reload after a no-show still knows that this player was there. */
export const joinedAtom: Atom.Writable<Joined | null> = Atom.keepAlive(
	Atom.writable(readJoined, (ctx, next: Joined | null) => {
		ctx.setSelf(next)
		try {
			sessionStorage.setItem(JOINED_KEY, JSON.stringify(next))
		} catch {
			// Storage can be full or off. The atom still has it until a reload.
		}
	}),
)
export const sceneAtom = Atom.keepAlive(Atom.make<Scene | null>(null))

export const requeueAtom = Atom.keepAlive(Atom.make<Requeue | null>(null))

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
	const setScene = useAtomSet(() => sceneAtom)
	return (level: Level, options?: { replace?: boolean }) => {
		setScene({ kind: "computer" })
		navigate("match", { search: `?vs=computer&level=${level}`, replace: options?.replace })
	}
}
