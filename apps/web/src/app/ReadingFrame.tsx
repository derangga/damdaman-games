import type { Element } from "solid-js"
import { m } from "../paraglide/messages.js"
import { LanguageSwitch } from "../ui/LanguageSwitch"
import { cameFromApp, screens, useNavigate } from "./router"
import type { Route } from "./router"
import "./reading-frame.css"

/** A page opened cold has nothing to go back to, so Back goes to the landing page. */
const BackLink = () => {
	const navigate = useNavigate()
	const onClick = (event: MouseEvent) => {
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
			return
		}
		event.preventDefault()
		if (cameFromApp()) {
			window.history.back()
		} else {
			navigate("landing", { replace: true })
		}
	}
	return (
		<a class="reading-back" href={screens.landing.path} onClick={onClick}>
			<svg
				width="22"
				height="22"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2.2"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M15 5l-7 7 7 7" />
			</svg>
			{m.common_back()}
		</a>
	)
}

export const ReadingFrame = (props: { route: Route; children: Element }) => (
	<div class="reading" style={{ "view-transition-name": `page-${props.route}` }}>
		<header class="reading-header">
			<BackLink />
			<span class="reading-wordmark">Dam-daman</span>
			<LanguageSwitch compact />
		</header>
		<main class="reading-main">{props.children}</main>
	</div>
)
