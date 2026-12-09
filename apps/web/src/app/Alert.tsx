import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js"
import { m } from "../paraglide/messages.js"
import "./lobby.css"

/** How long a notice stays. It waits while the pointer or focus is on it, or the tab is hidden. */
export const NOTICE_MS = 6000
/** The exit, matched to `.lobby-toast[data-leaving]`: the notice leaves faster than it came. */
const LEAVE_MS = 150

export type NoticeTone = "info" | "error"

const InfoIcon = () => (
	<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
		<path d="M12 11v6" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" />
		<circle cx="12" cy="6.5" r="1.8" fill="currentColor" />
	</svg>
)

const ErrorIcon = () => (
	<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
		<path d="M12 5v8" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" />
		<circle cx="12" cy="18" r="1.8" fill="currentColor" />
	</svg>
)

/** The 6 s countdown, paused while `paused()`. The time already spent is kept across pauses. */
const useCountdown = (paused: () => boolean, onEnd: () => void) => {
	let left = NOTICE_MS
	// A memo, so the timer restarts only when the pause flips, not when one of its causes changes under another.
	const isPaused = createMemo(paused)
	createEffect(isPaused, (stopped) => {
		if (stopped) {
			return
		}
		const started = performance.now()
		const timer = setTimeout(onEnd, left)
		return () => {
			clearTimeout(timer)
			left -= performance.now() - started
		}
	})
}

const useTabHidden = () => {
	const [hidden, setHidden] = createSignal(false)
	const onChange = () => setHidden(document.visibilityState === "hidden")
	onSettled(() => {
		onChange()
		document.addEventListener("visibilitychange", onChange)
		return () => document.removeEventListener("visibilitychange", onChange)
	})
	return hidden
}

const Toast = (props: { message: string; tone: NoticeTone; onDismiss: () => void }) => {
	const [leaving, setLeaving] = createSignal(false)
	const [hovered, setHovered] = createSignal(false)
	const [focused, setFocused] = createSignal(false)
	const hidden = useTabHidden()
	const close = () => setLeaving(true)
	useCountdown(() => hovered() || focused() || hidden() || leaving(), close)
	// The exit plays, then the store drops the notice. A newer notice remounts this, which clears the timer.
	createEffect(leaving, (isLeaving) => {
		if (!isLeaving) {
			return
		}
		const timer = setTimeout(() => props.onDismiss(), LEAVE_MS)
		return () => clearTimeout(timer)
	})
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Escape") {
			close()
		}
	}
	return (
		<div
			class="lobby-toast"
			data-tone={props.tone}
			data-leaving={leaving() || undefined}
			onPointerEnter={() => setHovered(true)}
			onPointerLeave={() => setHovered(false)}
		>
			<span class="lobby-toast-icon">{props.tone === "error" ? <ErrorIcon /> : <InfoIcon />}</span>
			<p>{props.message}</p>
			<button
				type="button"
				class="lobby-toast-close"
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
					stroke-width="2.6"
					stroke-linecap="round"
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
export const Alert = (props: {
	message: string | null
	tone: NoticeTone
	onDismiss: () => void
}) => (
	<div class="lobby-toasts" role="status" aria-live="polite" aria-atomic="false">
		{/* A list of one, so a new message mounts a fresh Toast (and its timer), as a key did. */}
		<For each={props.message === null ? [] : [props.message]}>
			{(message) => <Toast message={message} tone={props.tone} onDismiss={props.onDismiss} />}
		</For>
	</div>
)
