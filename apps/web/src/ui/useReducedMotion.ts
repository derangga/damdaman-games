import { useSyncExternalStore } from "react"

const QUERY = "(prefers-reduced-motion: reduce)"

const subscribe = (onChange: () => void) => {
	const media = window.matchMedia(QUERY)
	media.addEventListener("change", onChange)
	return () => media.removeEventListener("change", onChange)
}

/** True while the player asks their system for less motion. Follows the setting live. */
export const useReducedMotion = () =>
	useSyncExternalStore(
		subscribe,
		() => window.matchMedia(QUERY).matches,
		() => false,
	)
