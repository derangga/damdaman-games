import type { MouseEvent, ReactNode } from "react"
import { m } from "../paraglide/messages.js"
import { LanguageSwitch } from "../ui/LanguageSwitch"
import { cameFromApp, screens, useNavigate } from "./router"
import type { Route } from "./router"
import "./reading-frame.css"

/**
 * Back to the screen the player came from. A page opened cold has none, so Back goes to the landing page: a signed-out
 * visitor stays there, and a signed-in player is sent on to the lobby by App, whichever way they reached it.
 */
const BackLink = () => {
	const navigate = useNavigate()
	const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
		// Let the browser handle new-tab clicks and other modified clicks.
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
		<a className="reading-back" href={screens.landing.path} onClick={onClick}>
			<svg
				width="22"
				height="22"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.2"
				strokeLinecap="round"
				strokeLinejoin="round"
				aria-hidden="true"
			>
				<path d="M15 5l-7 7 7 7" />
			</svg>
			{m.common_back()}
		</a>
	)
}

/** The frame of a page that is read, not played, such as the rules and the privacy page. It works signed in or out, and has no tabs. */
export const ReadingFrame = ({ route, children }: { route: Route; children: ReactNode }) => (
	<div className="reading" style={{ viewTransitionName: `page-${route}` }}>
		<header className="reading-header">
			<BackLink />
			<span className="reading-wordmark">Dam-daman</span>
			<LanguageSwitch compact />
		</header>
		<main className="reading-main">{children}</main>
	</div>
)
