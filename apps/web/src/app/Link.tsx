import type { MouseEvent, ReactNode } from "react"
import { screens, useNavigate } from "./router"
import type { Route } from "./router"

export const Link = ({
	to,
	className,
	current = false,
	onGo,
	children,
}: {
	to: Route
	className?: string
	current?: boolean
	/** Runs in place of the move to `to`, for a way out that is not a plain push. `href` stays the real address. */
	onGo?: () => void
	children: ReactNode
}) => {
	const navigate = useNavigate()
	const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
		// Let the browser handle new-tab clicks and other modified clicks.
		if (event.defaultPrevented || event.button !== 0) {
			return
		}
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
			return
		}
		event.preventDefault()
		if (onGo) {
			onGo()
		} else {
			navigate(to)
		}
	}
	return (
		<a
			href={screens[to].path}
			className={className}
			aria-current={current ? "page" : undefined}
			onClick={onClick}
		>
			{children}
		</a>
	)
}
