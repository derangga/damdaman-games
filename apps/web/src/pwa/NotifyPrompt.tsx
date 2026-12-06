import { useState } from "react"
import { Button } from "../ui/Button"
import { notificationPermission } from "./notify"
import "./notify-prompt.css"

/**
 * Asks for the notification permission, which a browser grants only after a click. Shown while the player has not
 * decided, and never where the browser has no Notification API.
 */
export const NotifyPrompt = () => {
	const [permission, setPermission] = useState(notificationPermission)
	if (permission !== "default") {
		return null
	}
	return (
		<div className="notify-prompt">
			<Button.Slate
				onClick={() => {
					// A refused or failed request leaves the permission as it was, and the button goes away or stays.
					void Notification.requestPermission().then(() => setPermission(notificationPermission()))
				}}
			>
				Notify me about invites
			</Button.Slate>
		</div>
	)
}
