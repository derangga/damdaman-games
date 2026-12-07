import { useEffect, useRef } from "react"
import { m } from "../paraglide/messages.js"
import { Button } from "../ui/Button"
import "./lobby.css"

/** A message that takes focus when it appears, because an alert already in the page is often not announced. */
export const Alert = ({ message, onDismiss }: { message: string; onDismiss: () => void }) => {
	const alert = useRef<HTMLDivElement>(null)
	useEffect(() => {
		alert.current?.focus()
	}, [message])
	return (
		<div ref={alert} tabIndex={-1} role="alert" className="lobby-alert">
			<p>{message}</p>
			<Button.Slate onClick={onDismiss}>{m.common_dismiss()}</Button.Slate>
		</div>
	)
}
