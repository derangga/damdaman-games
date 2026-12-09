import { createSignal, onSettled, Show } from "solid-js"
import { fetchMe, startDevMatch } from "../auth/api"
import type { Me } from "../auth/api"
import { useNavigate } from "./router"

/** Local dev only, on the lobby: the signed-in user's id and the form that starts a dev match. */
export const DevPanel = () => {
	const [me, setMe] = createSignal<Me | null>(null)
	onSettled(() => {
		void fetchMe()
			.then(setMe)
			.catch(() => setMe(null))
	})
	return <Show when={me()}>{(user) => <DevMatch me={user()} />}</Show>
}

/** Until the Matchmaker exists (Phase 4), a match starts from the opponent's user id. */
const DevMatch = (props: { me: Me }) => {
	const navigate = useNavigate()
	const [opponent, setOpponent] = createSignal("")
	const [failed, setFailed] = createSignal(false)

	const start = async (event: SubmitEvent) => {
		event.preventDefault()
		const roomId = await startDevMatch(opponent().trim())
		setFailed(roomId === null)
		if (roomId === null) {
			return
		}
		// The router matches paths only, so the room goes in the URL by hand. That URL is the link for the other player.
		navigate("match", { search: `?room=${roomId}` })
	}

	return (
		<form onSubmit={(event) => void start(event)}>
			<p>
				Your user id: <code>{props.me.userId}</code>{" "}
				<button type="button" onClick={() => void navigator.clipboard.writeText(props.me.userId)}>
					Copy
				</button>
			</p>
			<label>
				Opponent&apos;s user id{" "}
				<input value={opponent()} onInput={(event) => setOpponent(event.currentTarget.value)} />
			</label>
			<button type="submit">Start a dev match</button>
			<Show when={failed()}>
				<p role="alert">Could not start the match. Is the opponent id right?</p>
			</Show>
		</form>
	)
}
