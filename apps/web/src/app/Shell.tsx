import { useEffect, useLayoutEffect, useRef, useState } from "react"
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
	friends: (
		<>
			<circle cx="9" cy="8" r="3.5" />
			<path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
			<path d="M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14a6.5 6.5 0 0 1 3.5 6" />
		</>
	),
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

const Face = ({ tab }: { tab: (typeof tabs)[number] }) => (
	<>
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
	</>
)

/** The clip that shows the current tab, and only it, out of the copy. Measured, because desktop tabs differ in width. */
const clipOf = (nav: HTMLElement) => {
	const link = nav.querySelector<HTMLElement>('a[aria-current="page"]')
	// The bar CSS hides measures 0 wide. Its first real clip comes when a resize shows it, and from no clip it cannot slide.
	if (!link || nav.clientWidth === 0) {
		return undefined
	}
	const right = nav.clientWidth - link.offsetLeft - link.offsetWidth
	const bottom = nav.clientHeight - link.offsetTop - link.offsetHeight
	const radius = getComputedStyle(link).borderTopLeftRadius
	return `inset(${link.offsetTop}px ${right}px ${bottom}px ${link.offsetLeft}px round ${radius})`
}

/**
 * The tab links, with a copy of them in the current tab's colours laid on top. Clipping the copy to the current tab
 * draws its paper and its navy label as one piece, so a tab change slides the clip and both move together.
 */
const TabLinks = ({ route, className }: { route: Route; className: string }) => {
	const active = currentTab(route)
	const nav = useRef<HTMLElement>(null)
	const [clip, setClip] = useState<string | undefined>()
	useLayoutEffect(() => {
		const el = nav.current
		if (!el) {
			return
		}
		const measure = () => setClip(clipOf(el))
		measure()
		// The hidden bar measures nothing until a resize shows it, and the font loading late widens the labels.
		const observer = new ResizeObserver(measure)
		observer.observe(el)
		return () => observer.disconnect()
	}, [active])
	return (
		<nav ref={nav} aria-label={m.nav_label()} className={className}>
			{tabs.map((tab) => (
				<Link key={tab.id} to={tab.to} className="shell-tab" current={tab.id === active}>
					<Face tab={tab} />
				</Link>
			))}
			<div
				className="shell-tab-copy"
				aria-hidden="true"
				style={clip ? { clipPath: clip } : { visibility: "hidden" }}
			>
				{tabs.map((tab) => (
					<span key={tab.id} className="shell-tab">
						<Face tab={tab} />
					</span>
				))}
			</div>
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
		{/* Named per screen, so the old page fades out where the player left it instead of morphing into the new one. */}
		<main className="shell-main" style={{ viewTransitionName: `page-${route}` }}>
			{children}
		</main>
		<TabLinks route={route} className="shell-tabs" />
	</div>
)
