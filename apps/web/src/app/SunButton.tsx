import { omit } from "solid-js"
import type { Element } from "solid-js"
import type { ButtonProps } from "../ui/Button"
import "../ui/button.css"
import "./lobby.css"

/** The yellow primary button of the lobby and setup mockups. Wants a place in ui/ with the others. */
export const SunButton = (props: ButtonProps & { children: Element }) => (
	<button
		type="button"
		class="gb gb-sun"
		{...omit(props, "children", "onClick")}
		onClick={(event) => props.onClick?.(event)}
	>
		{props.children}
	</button>
)
