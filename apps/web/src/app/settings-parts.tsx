import { m } from "../paraglide/messages.js"
import { ChevronLeftIcon } from "../ui/icons"
import { Link } from "./Link"
import { screens, useBackTo } from "./router"
import type { Route } from "./router"

/** The top of a screen under Settings: Back, and the screen's own title. */
export const SubHeader = (props: { route: Route }) => {
	const back = useBackTo("settings")
	return (
		<header class="settings-sub-header">
			<Link to="settings" onGo={back} class="settings-back">
				<ChevronLeftIcon size={22} />
				{/* Link takes no aria-label, so the name is text. */}
				<span class="sr-only">{m.common_back()}</span>
			</Link>
			<h1>{screens[props.route].title()}</h1>
		</header>
	)
}

export const Switch = (props: {
	label: string
	checked: boolean
	onChange: (value: boolean) => void
	disabled?: boolean
}) => (
	<label class="settings-switch">
		{props.label}
		<input
			type="checkbox"
			role="switch"
			aria-checked={props.checked ? "true" : "false"}
			checked={props.checked}
			disabled={props.disabled ?? false}
			onChange={(event) => props.onChange(event.currentTarget.checked)}
		/>
		<span class="settings-track" aria-hidden="true" />
	</label>
)
