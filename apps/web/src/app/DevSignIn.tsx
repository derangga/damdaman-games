import { useEffect, useState } from "react"
import type { FormEvent } from "react"
import { devSignIn, fetchMe, startDevMatch } from "../auth/api"
import type { Me } from "../auth/api"
import { useNavigate } from "./router"

/** Local-dev sign-in for the landing page. The real landing screen replaces it. */
export const DevSignIn = () => {
	const [name, setName] = useState("")
	const [me, setMe] = useState<Me | null>(null)
	const [failed, setFailed] = useState(false)

	useEffect(() => {
		void fetchMe().then(setMe)
	}, [])

	const submit = async (event: FormEvent) => {
		event.preventDefault()
		const ok = await devSignIn(name)
		setFailed(!ok)
		if (ok) {
			setMe(await fetchMe())
		}
	}

	return (
		<>
			<form onSubmit={(event) => void submit(event)}>
				<label>
					Display name{" "}
					<input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
				</label>
				<button type="submit">Dev sign-in</button>
				{failed && <p role="alert">Sign-in failed. Is `DEV_AUTH=true` in `.env`?</p>}
				{me && <p>Signed in as {me.name}</p>}
			</form>
			{me && <DevMatch me={me} />}
		</>
	)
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
