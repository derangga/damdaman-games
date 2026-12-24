import type { ComputerLevel } from "@damdaman/protocol"
import { Match, Switch } from "solid-js"

/** A tuyul: a small bald spirit child. */
const Easy = () => (
	<>
		<path
			d="M32 62L10 46Q8 74 34 82ZM118 62L140 46Q142 74 116 82Z"
			fill="#9fbccd"
			stroke="#22404f"
			stroke-width="4"
			stroke-linejoin="round"
		/>
		<ellipse cx="75" cy="68" rx="47" ry="54" fill="#b9d3e0" stroke="#22404f" stroke-width="4" />
		<path
			d="M75 15Q76 2 88 6"
			fill="none"
			stroke="#22404f"
			stroke-width="4"
			stroke-linecap="round"
		/>
		<ellipse cx="55" cy="68" rx="14" ry="16" fill="#ffffff" />
		<ellipse cx="95" cy="68" rx="14" ry="16" fill="#ffffff" />
		<circle cx="58" cy="71" r="8" fill="#10242e" />
		<circle cx="92" cy="71" r="8" fill="#10242e" />
		<circle cx="61" cy="68" r="2.5" fill="#ffffff" />
		<circle cx="95" cy="68" r="2.5" fill="#ffffff" />
		<path d="M52 94Q75 118 100 90Q88 100 75 100Q62 100 52 94Z" fill="#10242e" />
		<path d="M66 99L71 108L77 100Z" fill="#ffffff" />
	</>
)

/** A buto: a big green ogre. */
const Medium = () => (
	<>
		<path
			d="M58 30C48 14 62 0 75 2C88 0 102 14 92 30Z"
			fill="#2b1a10"
			stroke="#140b05"
			stroke-width="3"
			stroke-linejoin="round"
		/>
		<path d="M58 26H92" stroke="#ffc64d" stroke-width="7" stroke-linecap="round" />
		<circle cx="22" cy="72" r="11" fill="#4f9d4a" stroke="#14350f" stroke-width="4" />
		<circle cx="128" cy="72" r="11" fill="#4f9d4a" stroke="#14350f" stroke-width="4" />
		<path
			d="M30 48C40 26 110 26 120 48C134 92 114 126 75 126C36 126 16 92 30 48Z"
			fill="#6dbb55"
			stroke="#14350f"
			stroke-width="4"
		/>
		<path d="M36 54L68 68M114 54L82 68" stroke="#14350f" stroke-width="10" stroke-linecap="round" />
		<circle cx="54" cy="76" r="9" fill="#fff4c2" />
		<circle cx="96" cy="76" r="9" fill="#fff4c2" />
		<circle cx="56" cy="77" r="4" fill="#14350f" />
		<circle cx="94" cy="77" r="4" fill="#14350f" />
		<ellipse cx="75" cy="88" rx="13" ry="8" fill="#4f9d4a" />
		<path d="M46 101Q75 94 104 101Q96 118 75 118Q54 118 46 101Z" fill="#14240f" />
		<path d="M54 113L57 94L68 116ZM96 113L93 94L82 116Z" fill="#ffffff" />
	</>
)

/** Rahwana, from the approved design. */
const Hard = () => (
	<>
		<path
			d="M22 44C24 26 34 30 38 14C46 28 52 24 57 8C64 22 70 18 75 -4C80 18 86 22 93 8C98 24 104 28 112 14C116 30 126 26 128 44Z"
			fill="#ffc64d"
			stroke="#5a1606"
			stroke-width="3"
			stroke-linejoin="round"
		/>
		<circle cx="75" cy="28" r="6" fill="#e8432c" stroke="#5a1606" stroke-width="2" />
		<path
			d="M26 44H124C130 84 112 124 75 124C38 124 20 84 26 44Z"
			fill="#c9331f"
			stroke="#3a0b06"
			stroke-width="4"
		/>
		<path d="M36 62L66 72M114 62L84 72" stroke="#1d0302" stroke-width="7" stroke-linecap="round" />
		<ellipse cx="54" cy="78" rx="10" ry="8" fill="#ffe28a" />
		<ellipse cx="96" cy="78" rx="10" ry="8" fill="#ffe28a" />
		<circle cx="56" cy="79" r="4" fill="#1d0302" />
		<circle cx="94" cy="79" r="4" fill="#1d0302" />
		<path d="M50 100Q75 92 100 100Q92 116 75 116Q58 116 50 100Z" fill="#1d0302" />
		<path d="M57 99L61 88L66 97ZM93 99L89 88L84 97Z" fill="#ffffff" />
	</>
)

/** Decorative: the name next to it says who it is. */
export const ComputerFace = (props: { level: ComputerLevel; size: number }) => (
	<svg
		width={props.size}
		height={props.size}
		viewBox="0 0 150 130"
		overflow="visible"
		aria-hidden="true"
	>
		<Switch>
			<Match when={props.level === "easy"}>
				<Easy />
			</Match>
			<Match when={props.level === "medium"}>
				<Medium />
			</Match>
			<Match when={props.level === "hard"}>
				<Hard />
			</Match>
		</Switch>
	</svg>
)
