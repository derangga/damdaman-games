import type { ButtonHTMLAttributes, ReactNode } from "react"
import { playSound } from "../audio/engine"
import { m } from "../paraglide/messages.js"
import "./button.css"

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "className" | "children">

const Base = ({
	variant,
	children,
	...props
}: Props & {
	variant: "play" | "paper" | "dam" | "undo" | "cancel" | "slate" | "sun" | "kite"
	children: ReactNode
}) => (
	<button type="button" className={`gb gb-${variant}`} {...props}>
		{children}
	</button>
)

/** The click of a primary button: Play, Find a match and Rematch. */
const withClick =
	(onClick: Props["onClick"]): Props["onClick"] =>
	(event) => {
		playSound("click")
		onClick?.(event)
	}

const StoneIcon = () => (
	<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
		<circle cx="8" cy="8" r="7" fill="#E8432C" stroke="#9E2414" strokeWidth="1" />
	</svg>
)

const Badge = ({ count }: { count: number }) => (
	<span className="badge">
		<StoneIcon />×{count}
	</span>
)

/** The white Play button. `badge` is the number of stones the move captures. */
const Play = ({
	badge,
	label = m.button_play(),
	onClick,
	...props
}: Props & { badge?: number; label?: string }) => (
	<Base variant="play" onClick={withClick(onClick)} {...props}>
		<svg
			width="22"
			height="22"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="3"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M5 12.5 10 17.5 19 7" />
		</svg>
		{label}
		{badge ? <Badge count={badge} /> : null}
	</Base>
)

/** Icon only, so the label is required. */
const Undo = (props: Props & { "aria-label": string }) => (
	<Base variant="undo" {...props}>
		<svg
			width="24"
			height="24"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M9 14 4 9l5-5" />
			<path d="M4 9h11a5 5 0 0 1 0 10h-3" />
		</svg>
	</Base>
)

/** Kite red with the stones it takes. Disabled it shows as a dashed outline. */
const DAM = ({ badge = 3, ...props }: Props & { badge?: number }) => (
	<Base variant="dam" {...props}>
		<span className="gb-dam-label">DAM</span>
		{props.disabled ? null : <Badge count={badge} />}
	</Base>
)

/** Leaves DAM picking. Sits where DAM sits and looks like Undo. */
const Cancel = (props: Props) => (
	<Base variant="cancel" {...props}>
		{m.button_cancel()}
	</Base>
)

/** A slate button with a text label, for a quiet action such as Sign out. */
const Slate = ({ children, ...props }: Props & { children: ReactNode }) => (
	<Base variant="slate" {...props}>
		{children}
	</Base>
)

/** A kite-red button with a text label, for the one choice that cannot be undone, such as deleting the account. */
const Danger = ({ children, ...props }: Props & { children: ReactNode }) => (
	<Base variant="kite" {...props}>
		{children}
	</Base>
)

/** The yellow Rematch button, with the turning arrows. */
const Rematch = ({ children, onClick, ...props }: Props & { children: ReactNode }) => (
	<Base variant="sun" onClick={withClick(onClick)} {...props}>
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
			<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3" />
			<path d="M18 3v4h-4M6 21v-4h4" />
		</svg>
		{children}
	</Base>
)

/** A white button with a text label and no icon, for the quiet way out such as Back to lobby. */
const Paper = ({ children, ...props }: Props & { children: ReactNode }) => (
	<Base variant="paper" {...props}>
		{children}
	</Base>
)

/** A link that looks like a button, for a full-page navigation. `light` is white, `slate` is dark blue. */
const PageLink = ({
	tone,
	href,
	children,
}: {
	tone: "light" | "slate"
	href: string
	children: ReactNode
}) => (
	<a className={`gb gb-link gb-${tone === "light" ? "play" : "slate"}`} href={href}>
		{children}
	</a>
)

export const Button = { Play, Undo, DAM, Cancel, Slate, Danger, Rematch, Paper, PageLink }
