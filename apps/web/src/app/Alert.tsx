import { useEffect, useRef, useState } from "react"
import type { KeyboardEvent } from "react"
import { m } from "../paraglide/messages.js"
import "./lobby.css"

/** How long a notice stays. It waits while the pointer or focus is on it, or the tab is hidden. */
export const NOTICE_MS = 6000
/** The exit, matched to `.lobby-toast[data-leaving]`: the notice leaves faster than it came. */
const LEAVE_MS = 150

export type NoticeTone = "info" | "error"

const InfoIcon = () => (
	<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
		<path d="M12 11v6" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
		<circle cx="12" cy="6.5" r="1.8" fill="currentColor" />
	</svg>
)

const ErrorIcon = () => (
	<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
		<path d="M12 5v8" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
		<circle cx="12" cy="18" r="1.8" fill="currentColor" />
	</svg>
)

/** The 6 s countdown, paused while `paused`. The time already spent is kept across pauses. */
const useCountdown = (paused: boolean, onEnd: () => void) => {
	const left = useRef(NOTICE_MS)
	const end = useRef(onEnd)
	useEffect(() => {
		end.current = onEnd
	}, [onEnd])
	useEffect(() => {
		if (paused) {
			return
		}
		const started = performance.now()
		const timer = setTimeout(() => end.current(), left.current)
		return () => {
			clearTimeout(timer)
			left.current -= performance.now() - started
		}
	}, [paused])
}

const useTabHidden = () => {
	const [hidden, setHidden] = useState(false)
	useEffect(() => {
		const onChange = () => setHidden(document.visibilityState === "hidden")
		onChange()
		document.addEventListener("visibilitychange", onChange)
		return () => document.removeEventListener("visibilitychange", onChange)
	}, [])
	return hidden
}

const Toast = ({
	message,
	tone,
	onDismiss,
}: {
	message: string
	tone: NoticeTone
	onDismiss: () => void
}) => {
	const [leaving, setLeaving] = useState(false)
	const [hovered, setHovered] = useState(false)
	const [focused, setFocused] = useState(false)
	const hidden = useTabHidden()
	const close = () => setLeaving(true)
	useCountdown(hovered || focused || hidden || leaving, close)
	// The exit plays, then the store drops the notice. A newer notice remounts this, which clears the timer.
	useEffect(() => {
		if (!leaving) {
			return
		}
		const timer = setTimeout(onDismiss, LEAVE_MS)
		return () => clearTimeout(timer)
	}, [leaving, onDismiss])
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Escape") {
			close()
		}
	}
	return (
		<div
			className="lobby-toast"
			data-tone={tone}
			data-leaving={leaving || undefined}
			onPointerEnter={() => setHovered(true)}
			onPointerLeave={() => setHovered(false)}
		>
			<span className="lobby-toast-icon">{tone === "error" ? <ErrorIcon /> : <InfoIcon />}</span>
			<p>{message}</p>
			<button
				type="button"
				className="lobby-toast-close"
				aria-label={m.common_dismiss()}
				onClick={close}
				onFocus={() => setFocused(true)}
				onBlur={() => setFocused(false)}
				onKeyDown={onKeyDown}
			>
				<svg
					width="16"
					height="16"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.6"
					strokeLinecap="round"
					aria-hidden="true"
				>
					<path d="M6 6l12 12M18 6 6 18" />
				</svg>
			</button>
		</div>
	)
}

/**
 * A short notice over the page. It never takes focus, so the player keeps their place. The live region stays in the
 * page with or without a notice, because a region added together with its text is often not announced. It closes by
 * itself after `NOTICE_MS`, with the close button, or with Escape while the close button has focus.
 */
export const Alert = ({
	message,
	tone,
	onDismiss,
}: {
	message: string | null
	tone: NoticeTone
	onDismiss: () => void
}) => (
	<div className="lobby-toasts" role="status" aria-live="polite" aria-atomic="false">
		{message !== null && (
			<Toast key={message} message={message} tone={tone} onDismiss={onDismiss} />
		)}
	</div>
)
