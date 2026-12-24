import type { Title } from "@damdaman/protocol"
import { createEffect, createUniqueId, onSettled, Show } from "solid-js"
import { useReducedMotion } from "../ui/useReducedMotion"
import { startFire } from "./fire"
import { TITLE_NAMES } from "./names"
import { Behind, Crest, KINDS, Trim } from "./plate-art"
import { startMotion } from "./plate-motion"
import "./title-plate.css"

const Fire = (props: { once: boolean; still: boolean; scale: number }) => {
	let canvas: HTMLCanvasElement | undefined
	onSettled(() => (canvas ? startFire(canvas, props) : undefined))
	return <canvas ref={(node) => (canvas = node)} />
}

/** `scale` 1 is 420 by 150 px. `once` plays the motion a single time, for the opening scene. */
export const TitlePlate = (props: { title: Title; scale?: number; once?: boolean }) => {
	const uid = createUniqueId()
	// Also renders with no DOM, where there is nothing to move.
	const reduced = "window" in globalThis ? useReducedMotion() : () => true
	const scale = () => props.scale ?? 1
	const once = () => props.once === true
	const kind = () => KINDS[props.title]
	const name = () => TITLE_NAMES[props.title]
	let art: HTMLSpanElement | undefined
	createEffect(
		() => [props.title, once(), reduced()] as const,
		([, single, still]) => (art && !still ? startMotion(art, single) : undefined),
	)
	// A new key gives a new canvas: a released WebGL context cannot come back.
	const fireKey = () => props.title === "rahwana" && `${once()} ${reduced()} ${scale()}`
	return (
		<span
			class="title-plate"
			role="img"
			aria-label={name()}
			style={{ width: `${420 * scale()}px`, height: `${150 * scale()}px` }}
		>
			<span
				ref={(node) => (art = node)}
				class="title-plate-art"
				aria-hidden="true"
				style={{ transform: `scale(${scale()})` }}
			>
				<svg viewBox="0 0 420 150">
					<Behind title={props.title} />
				</svg>
				<svg viewBox="0 0 420 150">
					<defs>
						<linearGradient id={`${uid}-plate`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0" stop-color={kind().p1} />
							<stop offset="1" stop-color={kind().p2} />
						</linearGradient>
						<linearGradient id={`${uid}-edge`} x1="0" y1="0" x2="1" y2="1">
							<stop offset="0" stop-color={kind().e1} />
							<stop offset="0.55" stop-color={kind().e2} />
							<stop offset="1" stop-color={kind().e1} />
						</linearGradient>
					</defs>
					<path
						d="M62 46H370V98L358 110H50V58Z"
						fill={`url(#${uid}-plate)`}
						stroke={`url(#${uid}-edge)`}
						stroke-width="2.500"
						stroke-linejoin="round"
					/>
					<path
						d="M66 51H365V95.500L355.500 105H55V62Z"
						fill="none"
						stroke={kind().e1}
						stroke-width="1"
						opacity="0.350"
					/>
					<Crest title={props.title} edge={`${uid}-edge`} />
				</svg>
				<Show when={fireKey()} keyed>
					{(_key) => <Fire once={once()} still={reduced()} scale={scale()} />}
				</Show>
				<svg viewBox="0 0 420 150">
					<defs>
						<linearGradient id={`${uid}-text`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0.150" stop-color={kind().t1} />
							<stop offset="0.600" stop-color={kind().t2} />
							<stop offset="0.950" stop-color={kind().t3} />
						</linearGradient>
						<clipPath id={`${uid}-clip`}>
							<text
								x={kind().x}
								y="90"
								text-anchor="middle"
								font-size={`${kind().fs}`}
								font-weight="800"
								letter-spacing="0.500"
							>
								{name()}
							</text>
						</clipPath>
					</defs>
					<Trim title={props.title} edge={`${uid}-edge`} />
					<text
						x={kind().x}
						y="90"
						text-anchor="middle"
						font-size={`${kind().fs}`}
						font-weight="800"
						letter-spacing="0.500"
						fill={`url(#${uid}-text)`}
						stroke={kind().o}
						stroke-width="6"
						stroke-linejoin="round"
						style="paint-order: stroke"
					>
						{name()}
					</text>
					<g clip-path={`url(#${uid}-clip)`}>
						<rect
							data-m="sheen"
							x="20"
							y="40"
							width="34"
							height="80"
							fill="#ffffff"
							opacity="0.850"
							style="transform: skewX(-20deg)"
						/>
					</g>
				</svg>
			</span>
		</span>
	)
}
