import { CLOCK } from "@damdaman/protocol"
import { SoundToggle } from "../match/SoundToggle"
import { m } from "../paraglide/messages.js"
import type { ReactNode } from "react"

/**
 * The match screen's header. Phone: menu, title, sound. Desktop: wordmark, the title as one line, sound, menu.
 * `children` is the connection notice. `sub` replaces the line under the title.
 */
export const MatchHeader = ({
	title,
	online,
	sub,
	onMenu,
	children,
}: {
	title: string
	online: boolean
	sub?: string
	onMenu: () => void
	children?: ReactNode
}) => (
	<header className="match-head">
		<span className="match-wordmark">Dam-daman</span>
		<button
			type="button"
			className="icon-btn match-menu-btn"
			aria-label={m.match_menu()}
			aria-haspopup="dialog"
			onClick={onMenu}
		>
			<svg
				width="22"
				height="22"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				aria-hidden="true"
			>
				<line x1="4" y1="7" x2="20" y2="7" />
				<line x1="4" y1="12" x2="20" y2="12" />
				<line x1="4" y1="17" x2="14" y2="17" />
			</svg>
		</button>
		<div className="match-title">
			<h1>{title}</h1>
			<p>
				{sub ??
					(online
						? m.match_sub_online({
								minutes: CLOCK.bankSeconds / 60,
								increment: CLOCK.incrementSeconds,
							})
						: m.match_sub_local())}
			</p>
			{children}
		</div>
		<span className="match-sound">
			<SoundToggle />
		</span>
	</header>
)
