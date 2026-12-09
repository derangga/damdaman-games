import type { Api, UserId } from "@damdaman/protocol"
import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "../app/router"
import { useLobby } from "../lobby/store"
import { acceptRequest, deleteRequest, fetchFriends, removeFriend, sendRequest } from "./api"
import type { WriteResult } from "./api"
import { startPoll } from "./presence"

/** What a write that did not work tells the player. `gone` and `already` need nothing: the fetch after the write shows how things stand. */
export type FriendsProblem = "limit" | "rate_limited" | "failed"

const problemOf = (result: WriteResult): FriendsProblem | null =>
	result === "limit" || result === "rate_limited" || result === "failed" ? result : null

/**
 * The player's friends and requests. The lists load on mount and again when the lobby socket says they changed
 * (`friendsVersion`), so the screen follows the other side without a reload. A write fetches the lists once it is
 * done: the Worker only tells the other player. `list` is null until the first answer, and stays on the last one
 * after a failed fetch. Presence is pulled: the lists load again every `POLL_MS` while the screen is on, and when the
 * window gets focus. The Friends screen and the lobby panel never show together, so one poll runs at a time.
 */
export const useFriends = () => {
	const navigate = useNavigate()
	const { state } = useLobby()
	const [list, setList] = useState<Api.FriendsList | null>(null)
	const [failed, setFailed] = useState(false)
	const [pending, setPending] = useState<ReadonlySet<UserId>>(new Set())
	const [problem, setProblem] = useState<FriendsProblem | null>(null)
	// A newer fetch, or an unmount, makes the answer of an older one stale.
	const latest = useRef(0)
	const dropAnswers = useCallback(() => {
		latest.current++
	}, [])

	const load = useCallback(() => {
		const mine = ++latest.current
		void fetchFriends().then((result) => {
			if (mine !== latest.current) {
				return
			}
			if (result.kind === "signedOut") {
				// Replace, so Back does not return to a screen that needs a session.
				navigate("landing", { replace: true })
			} else if (result.kind === "unavailable") {
				setFailed(true)
			} else {
				setFailed(false)
				setList(result.list)
			}
		})
	}, [navigate])

	useEffect(() => {
		load()
		return dropAnswers
	}, [load, dropAnswers, state.friendsVersion])

	useEffect(() => startPoll(load), [load])

	/** Runs a write for `userId`: its buttons are disabled meanwhile, the lists are fetched after it, and a refusal shows. */
	const act = useCallback(
		async (userId: UserId, write: (userId: UserId) => Promise<WriteResult>) => {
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
		},
		[load, navigate],
	)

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
