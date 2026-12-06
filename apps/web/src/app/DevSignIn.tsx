import { useState } from "react"
import type { FormEvent } from "react"
import { devSignIn } from "../auth/api"
import { useNavigate } from "./router"

/** Local-dev sign-in under the real buttons on the landing page. A signed-in player goes on to the lobby. */
export const DevSignIn = () => {
	const navigate = useNavigate()
	const [name, setName] = useState("")
	const [failed, setFailed] = useState(false)

	const submit = async (event: FormEvent) => {
		event.preventDefault()
		const ok = await devSignIn(name)
		setFailed(!ok)
		if (ok) {
			navigate("lobby", { replace: true })
		}
	}

	return (
		<form onSubmit={(event) => void submit(event)}>
			<label>
				Display name <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
			</label>
			<button type="submit">Dev sign-in</button>
			{failed && <p role="alert">Sign-in failed. Is `DEV_AUTH=true` in `.env`?</p>}
		</form>
	)
}
