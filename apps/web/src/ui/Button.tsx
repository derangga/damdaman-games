import type { JSX } from "@solidjs/web"
import { omit, Show } from "solid-js"
import type { Element } from "solid-js"
import { playSound } from "../audio/engine"
import { m } from "../paraglide/messages.js"
import "./button.css"

/** A button's own attributes, with a plain click handler, so a wrapper can call it. */
export type ButtonProps = Omit<
	JSX.ButtonHTMLAttributes<HTMLButtonElement>,
	"type" | "class" | "children" | "onClick"
> & { onClick?: (event: MouseEvent) => void }

const Base = (
	props: ButtonProps & {
		variant: "play" | "paper" | "dam" | "undo" | "cancel" | "slate" | "sun" | "kite"
		children: Element
	},
) => (
	<button
		type="button"
		class={`gb gb-${props.variant}`}
		{...omit(props, "variant", "children", "onClick")}
		onClick={(event) => props.onClick?.(event)}
	>
		{props.children}
	</button>
)

/** The click of a primary button: Play, Find a match and Rematch. */
const withClick = (props: ButtonProps) => (event: MouseEvent) => {
	playSound("click")
	props.onClick?.(event)
}

const StoneIcon = () => (
	<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
		<circle cx="8" cy="8" r="7" fill="#E8432C" stroke="#9E2414" stroke-width="1" />
	</svg>
)

const Badge = (props: { count: number }) => (
	<span class="badge">
		<StoneIcon />×{props.count}
	</span>
)

/** The white Play button. `badge` is the number of stones the move captures. */
const Play = (props: ButtonProps & { badge?: number; label?: string }) => (
	<Base variant="play" {...omit(props, "badge", "label", "onClick")} onClick={withClick(props)}>
		<svg
			width="22"
			height="22"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="3"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M5 12.5 10 17.5 19 7" />
		</svg>
		{props.label ?? m.button_play()}
		<Show when={props.badge}>{(badge) => <Badge count={badge()} />}</Show>
	</Base>
)

/** Icon only, so the label is required. */
const Undo = (props: ButtonProps & { "aria-label": string }) => (
	<Base variant="undo" {...props}>
		<svg
			width="24"
			height="24"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d="M9 14 4 9l5-5" />
			<path d="M4 9h11a5 5 0 0 1 0 10h-3" />
		</svg>
	</Base>
)

/** Kite red with the stones it takes. Disabled it shows as a dashed outline. */
const DAM = (props: ButtonProps & { badge?: number }) => (
	<Base variant="dam" {...omit(props, "badge")}>
		<span class="gb-dam-label">DAM</span>
		<Show when={!props.disabled}>
			<Badge count={props.badge ?? 3} />
		</Show>
	</Base>
)

/** Leaves DAM picking. Sits where DAM sits and looks like Undo. */
const Cancel = (props: ButtonProps) => (
	<Base variant="cancel" {...props}>
		{m.button_cancel()}
	</Base>
)

/** A slate button with a text label, for a quiet action such as Sign out. */
const Slate = (props: ButtonProps & { children: Element }) => <Base variant="slate" {...props} />

/** A kite-red button with a text label, for the one choice that cannot be undone, such as deleting the account. */
const Danger = (props: ButtonProps & { children: Element }) => <Base variant="kite" {...props} />

/** The yellow Rematch button, with the turning arrows. */
const Rematch = (props: ButtonProps & { children: Element }) => (
	<Base variant="sun" {...omit(props, "children", "onClick")} onClick={withClick(props)}>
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
			<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3" />
			<path d="M18 3v4h-4M6 21v-4h4" />
		</svg>
		{props.children}
	</Base>
)

/** A white button with a text label and no icon, for the quiet way out such as Back to lobby. */
const Paper = (props: ButtonProps & { children: Element }) => <Base variant="paper" {...props} />

/** A link that looks like a button, for a full-page navigation. `light` is white, `slate` is dark blue. */
const PageLink = (props: { tone: "light" | "slate"; href: string; children: Element }) => (
	<a class={`gb gb-link gb-${props.tone === "light" ? "play" : "slate"}`} href={props.href}>
		{props.children}
	</a>
)

export const Button = { Play, Undo, DAM, Cancel, Slate, Danger, Rematch, Paper, PageLink }
