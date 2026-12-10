import type { Api, UserId } from "@damdaman/protocol"
import { createEffect, createMemo, createSignal, onSettled } from "solid-js"
import { useNavigate } from "../app/router"
import { useLobby } from "../lobby/store"
import { acceptRequest, deleteRequest, fetchFriends, removeFriend, sendRequest } from "./api"
import type { WriteResult } from "./api"
import { friendsCache } from "./cache"
import { startPoll } from "./presence"

/** What a write that did not work tells the player. `gone` and `already` need nothing: the fetch after the write shows how things stand. */
export type FriendsProblem = "limit" | "rate_limited" | "failed"

const problemOf = (result: WriteResult): FriendsProblem | null =>
	result === "limit" || result === "rate_limited" || result === "failed" ? result : null

/**
 * The player's friends and requests. The lists load on mount and again when the lobby socket says they changed
 * (`friendsVersion`), so the screen follows the other side without a reload. A write fetches the lists once it is
 * done: the Worker only tells the other player. `list` starts on the last one any screen saw, is null until the
 * first answer otherwise, and stays on the last one after a failed fetch. Presence is pulled: the lists load again
 * every `POLL_MS` while the screen is on, and when the window gets focus. The Friends screen and the lobby panel never
 * show together, so one poll runs at a time.
 */
export const useFriends = () => {
	const navigate = useNavigate()
	const lobby = useLobby()
	const [list, setList] = createSignal<Api.FriendsList | null>(friendsCache.get())
	const [failed, setFailed] = createSignal(false)
	const [pending, setPending] = createSignal<ReadonlySet<UserId>>(new Set())
	const [problem, setProblem] = createSignal<FriendsProblem | null>(null)
	// A newer fetch, or an unmount, makes the answer of an older one stale.
	let latest = 0
	// A write that finishes after the unmount still loads. Its answer must not refill the cache after a sign-out.
	let unmounted = false
	const dropAnswers = () => {
		latest++
	}

	const load = () => {
		const mine = ++latest
		void fetchFriends().then((result) => {
			if (unmounted || mine !== latest) {
				return
			}
			if (result.kind === "signedOut") {
				// Replace, so Back does not return to a screen that needs a session.
				navigate("landing", { replace: true })
			} else if (result.kind === "unavailable") {
				setFailed(true)
			} else {
				setFailed(false)
				friendsCache.save(result.list)
				setList(result.list)
			}
		})
	}

	// A memo, so only a new `friendsVersion` runs the effect, not every other change in the lobby state.
	const friendsVersion = createMemo(() => lobby.state().friendsVersion)
	createEffect(friendsVersion, () => {
		load()
		return dropAnswers
	})

	onSettled(() => {
		const stopPoll = startPoll(load)
		return () => {
			unmounted = true
			stopPoll()
		}
	})

	/** Runs a write for `userId`: its buttons are disabled meanwhile, the lists are fetched after it, and a refusal shows. */
	const act = async (userId: UserId, write: (userId: UserId) => Promise<WriteResult>) => {
		setProblem(null)
		setPending((ids) => new Set(ids).add(userId))
		const result = await write(userId)
		setPending((ids) => {
			const rest = new Set(ids)
			rest.delete(userId)
			return rest
		})
		if (result === "signed_out") {
			navigate("landing", { replace: true })
		} else {
			setProblem(problemOf(result))
			load()
		}
		return result
	}

	return {
		list,
		failed,
		pending,
		problem,
		reload: load,
		send: (userId: UserId) => act(userId, sendRequest),
		accept: (userId: UserId) => act(userId, acceptRequest),
		/** Declines a request the player got, or cancels one they sent. */
		decline: (userId: UserId) => act(userId, deleteRequest),
		remove: (userId: UserId) => act(userId, removeFriend),
	}
}
