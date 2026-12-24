import type { RoomId } from "@damdaman/protocol"
import { RegistryContext } from "@effect/atom-solid"
import { createEffect, createMemo, createSignal, onSettled, untrack, useContext } from "solid-js"
import { playSound } from "../audio/engine"
import {
	CLASH_FROM,
	CLASH_MS,
	ENTER_MS,
	HIT_AT,
	openingStage,
	sceneMatches,
} from "../match/opening"
import type { Stage } from "../match/opening"
import type { StartPhase } from "../match/start"
import type { MatchView } from "../match/types"
import { sceneAtom } from "./room"

/** Plays the scene that is due for this match, once. Read at mount: the scene is set before the screen opens. */
export const useOpening = (match: {
	readonly room: () => RoomId | null
	readonly solo: () => boolean
	readonly phase: () => StartPhase | null
	readonly status: () => MatchView["status"] | null
	readonly elsewhere: () => boolean
}) => {
	const registry = useContext(RegistryContext)
	const due = registry.get(sceneAtom)
	const scene = untrack(() => (sceneMatches(due, match.room(), match.solo()) ? due : null))
	const kind = scene?.kind ?? "room"
	const [entered, setEntered] = createSignal(false)
	const [over, setOver] = createSignal(false)
	// A dropped scene stays dropped, also when this tab takes the match back.
	const [ended, setEnded] = createSignal(scene === null)
	const stage = createMemo((): Stage =>
		ended()
			? "done"
			: openingStage({
					entered: entered(),
					over: over(),
					phase: match.phase(),
					status: match.status(),
					elsewhere: match.elsewhere(),
				}),
	)
	onSettled(() => {
		if (scene === null) {
			return
		}
		const timer = setTimeout(() => setEntered(true), ENTER_MS)
		return () => {
			clearTimeout(timer)
			// Leaving in the middle must not let "Return to the match" play it again.
			registry.set(sceneAtom, null)
		}
	})
	createEffect(stage, (current) => {
		if (current === "done" && scene !== null) {
			setEnded(true)
			registry.set(sceneAtom, null)
		}
		if (current !== "clash") {
			return
		}
		const hit = setTimeout(() => playSound("capture"), HIT_AT - CLASH_FROM[kind])
		const end = setTimeout(() => setOver(true), CLASH_MS[kind])
		return () => {
			clearTimeout(hit)
			clearTimeout(end)
		}
	})
	return { stage, kind, covered: () => stage() !== "done" }
}
