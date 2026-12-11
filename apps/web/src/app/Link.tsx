import type { Element } from "solid-js"
import { screens, useNavigate } from "./router"
import type { Route } from "./router"

export const Link = (props: {
	to: Route
	class?: string
	current?: boolean
	onGo?: () => void
	children: Element
}) => {
	const navigate = useNavigate()
	const onClick = (event: MouseEvent) => {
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
