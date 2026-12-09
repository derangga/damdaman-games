import { createSignal, Show } from "solid-js"
import { devSignIn } from "../auth/api"
import { useNavigate } from "./router"

/** Local-dev sign-in under the real buttons on the landing page. A signed-in player goes on to the lobby. */
export const DevSignIn = () => {
	const navigate = useNavigate()
	const [name, setName] = createSignal("")
	const [failed, setFailed] = createSignal(false)

	const submit = async (event: SubmitEvent) => {
		event.preventDefault()
		const ok = await devSignIn(name())
		setFailed(!ok)
		if (ok) {
			navigate("lobby", { replace: true })
		}
	}

	return (
		<form onSubmit={(event) => void submit(event)}>
			<label>
				Display name{" "}
				<input
					value={name()}
					maxlength={32}
					onInput={(event) => setName(event.currentTarget.value)}
				/>
			</label>
			<button type="submit">Dev sign-in</button>
			<Show when={failed()}>
				<p role="alert">Sign-in failed. Is `DEV_AUTH=true` in `.env`?</p>
			</Show>
		</form>
	)
}
