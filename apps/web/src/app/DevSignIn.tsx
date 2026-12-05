import { useEffect, useState, type FormEvent } from "react"
import { devSignIn, fetchMe } from "../auth/api"

/** Local-dev sign-in for the landing page. The real landing screen replaces it. */
export const DevSignIn = () => {
	const [name, setName] = useState("")
	const [me, setMe] = useState<string | null>(null)
	const [failed, setFailed] = useState(false)

	useEffect(() => {
		void fetchMe().then((user) => setMe(user?.name ?? null))
	}, [])

	const submit = async (event: FormEvent) => {
		event.preventDefault()
		const ok = await devSignIn(name)
		setFailed(!ok)
		if (ok) setMe((await fetchMe())?.name ?? null)
	}

	return (
		<form onSubmit={submit}>
			<label>
				Display name <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
			</label>
			<button type="submit">Dev sign-in</button>
			{failed && <p role="alert">Sign-in failed. Is `DEV_AUTH=true` in `.env`?</p>}
			{me && <p>Signed in as {me}</p>}
		</form>
	)
}
