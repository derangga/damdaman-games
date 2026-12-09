import { CLOCK } from "@damdaman/protocol"
import type { Element } from "solid-js"
import { SoundToggle } from "../match/SoundToggle"
import { m } from "../paraglide/messages.js"

/**
 * The match screen's header. Phone: menu, title, sound. Desktop: wordmark, the title as one line, sound, menu.
 * `children` is the connection notice. `sub` replaces the line under the title.
 */
export const MatchHeader = (props: {
	title: string
	online: boolean
	sub?: string
	onMenu: () => void
	children?: Element
}) => (
	<header class="match-head">
		<span class="match-wordmark">Dam-daman</span>
		<button
			type="button"
			class="icon-btn match-menu-btn"
			aria-label={m.match_menu()}
			aria-haspopup="dialog"
			onClick={() => props.onMenu()}
		>
			<svg
				width="22"
				height="22"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				aria-hidden="true"
			>
				<line x1="4" y1="7" x2="20" y2="7" />
				<line x1="4" y1="12" x2="20" y2="12" />
				<line x1="4" y1="17" x2="14" y2="17" />
			</svg>
		</button>
		<div class="match-title">
			<h1>{props.title}</h1>
			<p>
				{props.sub ??
					(props.online
						? m.match_sub_online({
								minutes: CLOCK.bankSeconds / 60,
								increment: CLOCK.incrementSeconds,
							})
						: m.match_sub_local())}
			</p>
			{props.children}
		</div>
		<span class="match-sound">
			<SoundToggle />
		</span>
	</header>
)
