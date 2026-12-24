import type { ComputerLevel, RoomId, Title, UserId } from "@damdaman/protocol"
import { useAtomValue } from "@effect/atom-solid"
import { createEffect, createSignal, onSettled, untrack } from "solid-js"
import type { Accessor } from "solid-js"
import { fetchMe } from "../auth/api"
import { meCache } from "../auth/cache"
import { guestAtom } from "../auth/guest"
import { readSignedInHint } from "../auth/hint"
import { newTitlesAtom } from "../match/store"
import { beatComputer } from "./api"
import { adoptPending, claimWin, readPending, sendPending } from "./pending"

const currentUserId = async (): Promise<UserId | null> =>
	meCache.get()?.userId ?? (await fetchMe().catch(() => null))?.userId ?? null

/** The titles the match on screen just earned. Empty for a guest, a loss or a title the player has. */
export const useNewTitles = (match: {
	readonly room: Accessor<RoomId | null>
	/** The level this player just beat, null until then. */
	readonly beaten: Accessor<ComputerLevel | null>
	/** Changes with each new game on the same screen. */
	readonly round: Accessor<number>
}): Accessor<ReadonlyArray<Title>> => {
	const online = useAtomValue(() => newTitlesAtom)
	const guest = useAtomValue(() => guestAtom)
	const [computer, setComputer] = createSignal<{
		readonly round: number
		readonly titles: ReadonlyArray<Title>
	} | null>(null)

	createEffect(
		() => ({ level: match.beaten(), round: untrack(match.round), guest: untrack(guest) }),
		(win) => {
			if (win.level === null) {
				return
			}
			let live = true
			void claimWin(win.level, {
				guest: win.guest,
				signedIn: readSignedInHint(),
				userId: currentUserId,
				send: beatComputer,
			}).then((titles) => {
				if (live) {
					setComputer({ round: win.round, titles })
				}
			})
			return () => {
				live = false
			}
		},
	)

	return () => {
		if (match.room() !== null) {
			return online()
		}
		const answer = computer()
		return match.beaten() !== null && answer?.round === match.round() ? answer.titles : []
	}
}

/** Sends the computer wins that an earlier visit could not. Mounted for a signed-in player only. */
export const useSendPendingWins = () => {
	onSettled(() => {
		void currentUserId().then((userId) => {
			if (userId === null) {
				return
			}
			adoptPending(userId)
			void sendPending(userId, readPending(userId), beatComputer)
		})
	})
}
