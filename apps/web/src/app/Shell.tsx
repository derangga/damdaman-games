import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import { fetchMe } from "../auth/api"
import type { Me } from "../auth/api"
import { m } from "../paraglide/messages.js"
import { Avatar } from "./Avatar"
import { Link } from "./Link"
import type { Route } from "./router"
import { currentTab, tabs } from "./shell-tabs"
import type { Tab } from "./shell-tabs"
import "./shell.css"

const icons: Record<Tab, ReactNode> = {
	play: <path d="M7 5l12 7-12 7z" fill="currentColor" />,
	history: (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7v5l3 2" />
		</>
	),
	settings: (
		<>
			<circle cx="12" cy="12" r="3" />
			<path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
		</>
	),
}

const TabLinks = ({ route, className }: { route: Route; className: string }) => {
	const active = currentTab(route)
	return (
		<nav aria-label={m.nav_label()} className={className}>
			{tabs.map((tab) => (
				<Link key={tab.id} to={tab.to} className="shell-tab" current={tab.id === active}>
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
						{icons[tab.id]}
					</svg>
					{tab.label()}
				</Link>
			))}
		</nav>
	)
}

/** From 900px up: the wordmark, the three links and the player. */
const HeaderBar = ({ route }: { route: Route }) => {
	const [me, setMe] = useState<Me | null>(null)
	useEffect(() => {
		void fetchMe()
			.then(setMe)
			.catch(() => setMe(null))
	}, [])
	return (
		<header className="shell-header">
			<Link to="lobby" className="shell-wordmark">
				Dam-daman
			</Link>
			<TabLinks route={route} className="shell-links" />
			{me && (
				<div className="shell-user">
					<Avatar name={me.name} />
					{me.name}
				</div>
			)}
		</header>
	)
}

/** The frame of the signed-in screens: a header on wide screens, a tab bar at the foot of narrow ones. CSS picks one. */
export const Shell = ({ route, children }: { route: Route; children: ReactNode }) => (
	<div className="shell">
		<HeaderBar route={route} />
		<main className="shell-main">{children}</main>
		<TabLinks route={route} className="shell-tabs" />
	</div>
)
