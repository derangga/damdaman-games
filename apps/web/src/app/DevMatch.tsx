import { createSignal, Show } from "solid-js"
import { startDevMatch } from "../auth/api"
import type { Me } from "../auth/api"
import { useMe } from "../auth/use-me"
import { useNavigate } from "./router"

export const DevPanel = () => {
	const { me } = useMe()
	return <Show when={me()}>{(user) => <DevMatch me={user()} />}</Show>
}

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
		// The router matches paths only, so the room goes in the URL by hand.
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
