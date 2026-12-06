import type { ButtonHTMLAttributes, ReactNode } from "react"
import "../ui/button.css"
import "./lobby.css"

/** The yellow primary button of the lobby and setup mockups. Wants a place in ui/ with the others. */
export const SunButton = ({
	children,
	...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "className" | "children"> & {
	children: ReactNode
}) => (
	<button type="button" className="gb gb-sun" {...props}>
		{children}
	</button>
)
