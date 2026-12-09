import type { Mode, PointId, Seat } from "@damdaman/engine"
import { THEMES } from "@damdaman/renderer"
import type { BoardTheme } from "@damdaman/renderer"
import { createMemo, For, Show } from "solid-js"
import { frameRects, miniBoardGeometry, STEP, STONE, STONE_R } from "./mini-board"
import type { PlacedStone } from "./mini-board"
import "./mini-board.css"

type Props = {
	mode: Mode
	theme: BoardTheme
	/** `true` draws the starting stones, a list draws those stones. Without it the board is bare. */
	stones?: boolean | ReadonlyArray<PlacedStone>
	/** The points of a move, first to last, drawn as an arrow over the board. */
	path?: ReadonlyArray<PointId>
	class?: string
}

/** A stone is a king when its crown is drawn on it. The points are measured from the stone's centre. */
const CROWN = "-8,5 -9,-5 -4,-1 0,-7 4,-1 9,-5 8,5"

const Stone = (props: { stone: { x: number; y: number; seat: Seat; king: boolean } }) => {
	const look = () => STONE[props.stone.seat]
	const ring = () => {
		const c = look()
		return "ring" in c ? c.ring : null
	}
	return (
		<g>
			<circle cx={props.stone.x} cy={props.stone.y + 3} r={STONE_R} fill={look().shade} />
			<Show
				when={ring()}
				fallback={
					<>
						<circle cx={props.stone.x} cy={props.stone.y} r={STONE_R} fill={look().face} />
						<ellipse
							cx={props.stone.x - 5}
							cy={props.stone.y - 7}
							rx={7.7}
							ry={4.2}
							fill="#FFFFFF"
							opacity={0.45}
						/>
					</>
				}
			>
				{(color) => (
					<>
						<circle
							cx={props.stone.x}
							cy={props.stone.y}
							r={STONE_R - 2}
							fill={look().face}
							stroke={color()}
							stroke-width={4.1}
						/>
						<circle cx={props.stone.x} cy={props.stone.y} r={4.1} fill={color()} />
					</>
				)}
			</Show>
			<Show when={props.stone.king}>
				<polygon
					points={CROWN}
					transform={`translate(${props.stone.x} ${props.stone.y})`}
					fill="#FFD60A"
					stroke="#231A00"
					stroke-width={2}
					stroke-linejoin="round"
				/>
			</Show>
		</g>
	)
}

/** A small, decorative picture of a board in a theme's colours. Texture, grain and light strokes are left out. */
export const MiniBoard = (props: Props) => {
	const theme = () => THEMES[props.theme]
	const g = createMemo(() =>
		miniBoardGeometry(props.mode, {
			stones:
				props.stones === true || props.stones === false || props.stones === undefined
					? undefined
					: props.stones,
			path: props.path,
		}),
	)
	const rects = createMemo(() => frameRects(g(), theme().edge))
	return (
		<svg
			class={["mini-board", props.class]}
			viewBox={`0 0 ${g().width} ${g().height}`}
			aria-hidden="true"
		>
			<rect
				x={rects().shadow.x}
				y={rects().shadow.y}
				width={rects().shadow.w}
				height={rects().shadow.h}
				rx={rects().shadow.rx}
				fill={theme().edge.color}
				opacity={theme().edge.alpha}
			/>
			<rect
				x={rects().frame.x}
				y={rects().frame.y}
				width={rects().frame.w}
				height={rects().frame.h}
				rx={rects().frame.rx}
				fill={theme().frame}
			/>
			<Show when={theme().triangle}>
				{(triangle) => (
					<For each={g().triangles}>
						{(points, i) => (
							<polygon points={points} fill={i() === 0 ? triangle().theirs : triangle().yours} />
						)}
					</For>
				)}
			</Show>
			<g
				stroke={theme().line.color}
				stroke-width={theme().line.width * STEP}
				stroke-linecap="round"
				opacity={theme().line.alpha}
			>
				<For each={g().lines}>{(l) => <line {...l} />}</For>
			</g>
			<Show when={g().path}>
				{(path) => (
					<g aria-hidden="true">
						<polyline
							points={path().line}
							fill="none"
							stroke="#0B2E66"
							stroke-opacity={0.4}
							stroke-width={10}
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
						<polyline
							points={path().line}
							fill="none"
							stroke="#FFD60A"
							stroke-width={5}
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
						<polygon
							points={path().head}
							fill="#FFD60A"
							stroke="#0B2E66"
							stroke-opacity={0.4}
							stroke-width={2}
							stroke-linejoin="round"
						/>
					</g>
				)}
			</Show>
			<Show when={props.stones !== undefined && props.stones !== false}>
				<For each={g().stones}>{(stone) => <Stone stone={stone} />}</For>
			</Show>
		</svg>
	)
}
