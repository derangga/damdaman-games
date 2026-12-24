import type { RoomId } from "@damdaman/protocol"
import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-solid"
import { createEffect, createMemo, createSignal } from "solid-js"
import { lobbyActions, lobbyAtom } from "../lobby/store"
import { joinSecondsLeft, nextJoined, START_MS, startPhase } from "../match/start"
import type { Connection, MatchView } from "../match/types"
import { can } from "./lobby-messages"
import { foundAtom, joinedAtom, requeueAtom } from "./room"
import { useNavigate } from "./router"

/** The part of an online match before its first turn: who is missing, and what a match that never starts leads to. */
export const useMatchStart = (match: {
	readonly room: () => RoomId | null
	readonly view: () => MatchView | null
	readonly connection: () => Connection
	readonly serverNow: () => number
	readonly leave: () => void
}) => {
	const navigate = useNavigate()
	const [found, setFound] = useAtom(() => foundAtom)
	const [joined, setJoined] = useAtom(() => joinedAtom)
	const setRequeue = useAtomSet(() => requeueAtom)
	const canInvite = useAtomValue(
		() => lobbyAtom,
		(lobby) => can(lobby.status, lobby.connection).invite,
	)
	const foundHere = createMemo(() => {
		const held = found()
		return held !== null && held.roomId === match.room() ? held : null
	})
	createEffect(match.view, (current) => {
		if (match.room() !== null && current !== null) {
			setJoined((held) => nextJoined(held, current))
		}
	})
	const [lateFor, setLateFor] = createSignal<RoomId | null>(null)
	createEffect(foundHere, (held) => {
		if (held === null) {
			return
		}
		const timer = setTimeout(
			() => setLateFor(held.roomId),
			Math.max(0, held.at + START_MS - Date.now()),
		)
		return () => clearTimeout(timer)
	})
	const phase = createMemo(() => {
		const roomId = match.room()
		return roomId === null
			? null
			: startPhase({
					roomId,
					view: match.view(),
					joined: joined(),
					found: found(),
					connection: match.connection(),
					late: lateFor() === roomId,
				})
	})
	const opponent = () => {
		const current = match.view()
		return current !== null && current.roomId === match.room()
			? current.seats[current.you === "A" ? "B" : "A"]
			: (foundHere()?.opponent ?? null)
	}
	const opponentName = () => opponent()?.name ?? ""

	const [leaving, setLeaving] = createSignal(false)
	const queueAgain = (missed: string | null) => {
		const held = foundHere()
		if (held?.origin?.kind !== "queue") {
			return navigate("setup", { replace: true })
		}
		const { mode, preset } = held.origin
		setLeaving(true)
		setRequeue({ mode, preset, missed, step: "pending" })
		// Used once: the browser's Forward to this match must not queue again.
		setFound({ ...held, origin: null })
		match.leave()
	}
	createEffect(
		() => phase() === "requeue",
		(requeues) => {
			if (requeues) {
				queueAgain(opponentName())
			}
		},
	)

	return {
		phase,
		leaving,
		opponent,
		opponentName,
		canInvite,
		waiting: () => {
			const current = phase()
			const card = opponent()
			return card !== null && (current === "waiting-them" || current === "waiting-you")
				? {
						opponent: card,
						missing: current === "waiting-you" ? ("you" as const) : ("them" as const),
					}
				: null
		},
		secondsLeft: () => {
			const current = match.view()
			return current === null ? null : joinSecondsLeft(current.startedAt, match.serverNow())
		},
		findMatch: () => queueAgain(null),
		inviteAgain: () => {
			const current = match.view()
			const card = opponent()
			if (current !== null && card !== null) {
				lobbyActions.sendInvite(card.userId, current.setup)
				match.leave()
			}
		},
	}
}
