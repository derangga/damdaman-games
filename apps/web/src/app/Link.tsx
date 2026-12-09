import type { Element } from "solid-js"
import { screens, useNavigate } from "./router"
import type { Route } from "./router"

export const Link = (props: {
	to: Route
	class?: string
	current?: boolean
	/** Runs in place of the move to `to`, for a way out that is not a plain push. `href` stays the real address. */
	onGo?: () => void
	children: Element
}) => {
	const navigate = useNavigate()
	const onClick = (event: MouseEvent) => {
		// Let the browser handle new-tab clicks and other modified clicks.
		if (event.defaultPrevented || event.button !== 0) {
			return
		}
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
			return
		}
		event.preventDefault()
		if (props.onGo) {
			props.onGo()
		} else {
			navigate(props.to)
		}
	}
	return (
		<a
			href={screens[props.to].path}
			class={props.class}
			aria-current={props.current ? "page" : undefined}
			onClick={onClick}
		>
			{props.children}
		</a>
	)
}
