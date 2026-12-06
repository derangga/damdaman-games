import { useAtom } from "@effect/atom-react"
import { useEffect, useRef, useState } from "react"
import { closeAudio } from "../audio/engine"
import { mutedAtom } from "../audio/sound"
import { logout } from "../auth/api"
import { disconnectLobby } from "../lobby/store"
import { Button } from "../ui/Button"
import { useNavigate } from "./router"
import "./settings.css"

/** Placeholder except for the mute switch and sign out. The volume sliders and the rest of the mockup come with their own issues. */
export const Settings = () => {
	const navigate = useNavigate()
	const [muted, setMuted] = useAtom(mutedAtom)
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
			// Close the lobby socket, or it stays open on the old session.
			disconnectLobby()
			// The audio context ends with the session. The next tap opens a new one.
			closeAudio()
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
				<label className="settings-switch">
					<input
						type="checkbox"
						checked={muted}
						onChange={(event) => setMuted(event.target.checked)}
					/>
					Mute everything
				</label>
			</section>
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
