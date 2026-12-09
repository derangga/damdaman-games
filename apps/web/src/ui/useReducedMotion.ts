import { createSignal, onSettled } from "solid-js"

const QUERY = "(prefers-reduced-motion: reduce)"

/** True while the player asks their system for less motion. Follows the setting live. False where there is no `matchMedia`, as in a test render. */
export const useReducedMotion = () => {
	const [reduced, setReduced] = createSignal(
		"matchMedia" in window && window.matchMedia(QUERY).matches,
	)
	onSettled(() => {
		const media = window.matchMedia(QUERY)
		const onChange = () => setReduced(media.matches)
		media.addEventListener("change", onChange)
		return () => media.removeEventListener("change", onChange)
	})
	return reduced
}
