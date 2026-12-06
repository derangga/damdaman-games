import { useEffect, useRef, useState } from "react"
import { logout } from "../auth/api"
import { Button } from "../ui/Button"
import { useNavigate } from "./router"
import "./settings.css"

/** Placeholder except for sign out. The rest of the mockup comes with its own issue. */
export const Settings = () => {
	const navigate = useNavigate()
	const [busy, setBusy] = useState(false)
	const [failed, setFailed] = useState(false)

	const alert = useRef<HTMLParagraphElement>(null)
	useEffect(() => {
		if (failed) {
			alert.current?.focus()
		}
	}, [failed])

	const signOut = async () => {
		setBusy(true)
		setFailed(false)
		const ok = await logout()
		setBusy(false)
		if (ok) {
			// Replace, so Back does not return to a screen that needs a session.
			navigate("landing", { replace: true })
		} else {
			setFailed(true)
		}
	}

	return (
		<>
			<h1>Settings</h1>
			<section className="settings-account">
				<Button.Slate disabled={busy} onClick={() => void signOut()}>
					Sign out
				</Button.Slate>
				{failed && (
					<p ref={alert} tabIndex={-1} role="alert">
						We could not sign you out, so you are still signed in. Check your connection, then try
						again.
					</p>
				)}
			</section>
		</>
	)
}
