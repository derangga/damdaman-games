import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import type { Element } from "solid-js"
import { fetchMe } from "../auth/api"
import type { Me } from "../auth/api"
import { m } from "../paraglide/messages.js"
import { Avatar } from "./Avatar"
import { Link } from "./Link"
import type { Route } from "./router"
import { currentTab, tabs } from "./shell-tabs"
import type { Tab } from "./shell-tabs"
import "./shell.css"

const icons: Record<Tab, () => Element> = {
	play: () => <path d="M7 5l12 7-12 7z" fill="currentColor" />,
	friends: () => (
		<>
			<circle cx="9" cy="8" r="3.5" />
			<path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
			<path d="M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14a6.5 6.5 0 0 1 3.5 6" />
		</>
	),
	history: () => (
		<>
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7v5l3 2" />
		</>
	),
	settings: () => (
		<>
			<circle cx="12" cy="12" r="3" />
			<path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
		</>
	),
}

const Face = (props: { tab: (typeof tabs)[number] }) => (
	<>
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
			{icons[props.tab.id]()}
		</svg>
		{props.tab.label()}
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
const TabLinks = (props: { route: Route; class: string }) => {
	const active = createMemo(() => currentTab(props.route))
	let nav: HTMLElement | undefined
	const [clip, setClip] = createSignal<string | undefined>()
	createEffect(active, () => {
		const el = nav
		if (!el) {
			return
		}
		const measure = () => setClip(clipOf(el))
		measure()
		// The hidden bar measures nothing until a resize shows it, and the font loading late widens the labels.
		const observer = new ResizeObserver(measure)
		observer.observe(el)
		return () => observer.disconnect()
	})
	return (
		<nav ref={(node) => (nav = node)} aria-label={m.nav_label()} class={props.class}>
			<For each={tabs}>
				{(tab) => (
					<Link to={tab.to} class="shell-tab" current={tab.id === active()}>
						<Face tab={tab} />
					</Link>
				)}
			</For>
			<div
				class="shell-tab-copy"
				aria-hidden="true"
				style={clip() ? { "clip-path": clip() } : { visibility: "hidden" }}
			>
				<For each={tabs}>
					{(tab) => (
						<span class="shell-tab">
							<Face tab={tab} />
						</span>
					)}
				</For>
			</div>
		</nav>
	)
}

/** From 900px up: the wordmark, the three links and the player. */
const HeaderBar = (props: { route: Route }) => {
	const [me, setMe] = createSignal<Me | null>(null)
	onSettled(() => {
		void fetchMe()
			.then(setMe)
			.catch(() => setMe(null))
	})
	return (
		<header class="shell-header">
			<Link to="lobby" class="shell-wordmark">
				Dam-daman
			</Link>
			<TabLinks route={props.route} class="shell-links" />
			<Show when={me()}>
				{(user) => (
					<div class="shell-user">
						<Avatar name={user().name} />
						{user().name}
					</div>
				)}
			</Show>
		</header>
	)
}

/** The frame of the signed-in screens: a header on wide screens, a tab bar at the foot of narrow ones. CSS picks one. */
export const Shell = (props: { route: Route; children: Element }) => (
	<div class="shell">
		<HeaderBar route={props.route} />
		{/* Named per screen, so the old page fades out where the player left it instead of morphing into the new one. */}
		<main class="shell-main" style={{ "view-transition-name": `page-${props.route}` }}>
			{props.children}
		</main>
		<TabLinks route={props.route} class="shell-tabs" />
	</div>
)
