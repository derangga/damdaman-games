import { useEffect, useState } from "react"
import type { FormEvent } from "react"
import { fetchMe, startDevMatch } from "../auth/api"
import type { Me } from "../auth/api"
import { useNavigate } from "./router"

/** Local dev only, on the lobby: the signed-in user's id and the form that starts a dev match. */
export const DevPanel = () => {
	const [me, setMe] = useState<Me | null>(null)
	useEffect(() => {
		void fetchMe()
			.then(setMe)
			.catch(() => setMe(null))
	}, [])
	return me && <DevMatch me={me} />
}

/** Until the Matchmaker exists (Phase 4), a match starts from the opponent's user id. */
const DevMatch = ({ me }: { me: Me }) => {
	const navigate = useNavigate()
	const [opponent, setOpponent] = useState("")
	const [failed, setFailed] = useState(false)

	const start = async (event: FormEvent) => {
		event.preventDefault()
		const roomId = await startDevMatch(opponent.trim())
		setFailed(roomId === null)
		if (roomId === null) {
			return
		}
		// The router matches paths only, so the room goes in the URL by hand. That URL is the link for the other player.
		window.history.pushState(null, "", `/match?room=${roomId}`)
		navigate("match")
	}

	return (
		<form onSubmit={(event) => void start(event)}>
			<p>
				Your user id: <code>{me.userId}</code>{" "}
				<button type="button" onClick={() => void navigator.clipboard.writeText(me.userId)}>
					Copy
				</button>
			</p>
			<label>
				Opponent&apos;s user id{" "}
				<input value={opponent} onChange={(e) => setOpponent(e.target.value)} />
			</label>
			<button type="submit">Start a dev match</button>
			{failed && <p role="alert">Could not start the match. Is the opponent id right?</p>}
		</form>
	)
}
