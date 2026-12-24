import type { Element } from "solid-js"

/** Decorative: the button or the text next to it names it. */
const Line = (props: { size?: number; children: Element }) => (
	<svg
		width={props.size ?? 18}
		height={props.size ?? 18}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2.4"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{props.children}
	</svg>
)

type IconProps = { size?: number }

export const SearchIcon = (props: IconProps) => (
	<Line size={props.size}>
		<circle cx="11" cy="11" r="6.5" />
		<path d="m16 16 4 4" />
	</Line>
)

export const UserPlusIcon = (props: IconProps) => (
	<Line size={props.size}>
		<circle cx="9" cy="8" r="3.5" />
		<path d="M3 19.5c.8-3.2 3.2-5 6-5s5.2 1.8 6 5M18.5 8v6M15.5 11h6" />
	</Line>
)

export const UserMinusIcon = (props: IconProps) => (
	<Line size={props.size}>
		<circle cx="9" cy="8" r="3.5" />
		<path d="M3 19.5c.8-3.2 3.2-5 6-5s5.2 1.8 6 5M15.5 11h6" />
	</Line>
)

export const CheckIcon = (props: IconProps) => (
	<Line size={props.size}>
		<path d="m5 12.5 4.5 4.5L19 7.5" />
	</Line>
)

export const CloseIcon = (props: IconProps) => (
	<Line size={props.size}>
		<path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
	</Line>
)

export const ClockIcon = (props: IconProps) => (
	<Line size={props.size}>
		<circle cx="12" cy="12" r="8" />
		<path d="M12 8v4.5l3 1.5" />
	</Line>
)

export const PlayIcon = (props: IconProps) => (
	<svg width={props.size ?? 18} height={props.size ?? 18} viewBox="0 0 24 24" aria-hidden="true">
		<path
			d="M8 5.5v13a1 1 0 0 0 1.5.9l10-6.5a1 1 0 0 0 0-1.7l-10-6.5A1 1 0 0 0 8 5.5Z"
			fill="currentColor"
		/>
	</svg>
)

export const ChevronLeftIcon = (props: IconProps) => (
	<Line size={props.size}>
		<path d="M15 5l-7 7 7 7" />
	</Line>
)

export const ChevronRightIcon = (props: IconProps) => (
	<Line size={props.size}>
		<path d="m9 5 7 7-7 7" />
	</Line>
)

export const BoardIcon = (props: IconProps) => (
	<Line size={props.size}>
		<rect x="4" y="4" width="16" height="16" rx="3" />
		<path d="M12 4v16M4 12h16M5.5 5.5l13 13M18.5 5.5l-13 13" />
	</Line>
)

export const SpeakerIcon = (props: IconProps) => (
	<Line size={props.size}>
		<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
		<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
	</Line>
)

export const TitleIcon = (props: IconProps) => (
	<Line size={props.size}>
		<circle cx="12" cy="9" r="5.5" />
		<path d="m8.5 13.5-1.5 7 5-2.5 5 2.5-1.5-7" />
	</Line>
)

export const LockIcon = (props: IconProps) => (
	<Line size={props.size}>
		<rect x="5" y="11" width="14" height="9" rx="2" />
		<path d="M8 11V8a4 4 0 0 1 8 0v3" />
	</Line>
)
