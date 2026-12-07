import type { Mode, PointId } from "@damdaman/engine"
import { THEMES } from "@damdaman/renderer"
import type { BoardTheme } from "@damdaman/renderer"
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
	className?: string
}

/** A stone is a king when its crown is drawn on it. The points are measured from the stone's centre. */
const CROWN = "-8,5 -9,-5 -4,-1 0,-7 4,-1 9,-5 8,5"

/** A small, decorative picture of a board in a theme's colours. Texture, grain and light strokes are left out. */
export const MiniBoard = ({ mode, theme, stones = false, path, className }: Props) => {
	const { frame, edge, triangle, line } = THEMES[theme]
	const g = miniBoardGeometry(mode, {
		stones: stones === true || stones === false ? undefined : stones,
		path,
	})
	const { frame: f, shadow: d } = frameRects(g, edge)
	return (
		<svg
			className={className === undefined ? "mini-board" : `mini-board ${className}`}
			viewBox={`0 0 ${g.width} ${g.height}`}
			aria-hidden="true"
		>
			<rect
				x={d.x}
				y={d.y}
				width={d.w}
				height={d.h}
				rx={d.rx}
				fill={edge.color}
				opacity={edge.alpha}
			/>
			<rect x={f.x} y={f.y} width={f.w} height={f.h} rx={f.rx} fill={frame} />
			{triangle !== null &&
				g.triangles.map((points, i) => (
					<polygon key={points} points={points} fill={i === 0 ? triangle.theirs : triangle.yours} />
				))}
			<g
				stroke={line.color}
				strokeWidth={line.width * STEP}
				strokeLinecap="round"
				opacity={line.alpha}
			>
				{g.lines.map((l) => (
					<line key={`${l.x1},${l.y1},${l.x2},${l.y2}`} {...l} />
				))}
			</g>
			{g.path && (
				<g aria-hidden="true">
					<polyline
						points={g.path.line}
						fill="none"
						stroke="#0B2E66"
						strokeOpacity={0.4}
						strokeWidth={10}
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
					<polyline
						points={g.path.line}
						fill="none"
						stroke="#FFD60A"
						strokeWidth={5}
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
					<polygon
						points={g.path.head}
						fill="#FFD60A"
						stroke="#0B2E66"
						strokeOpacity={0.4}
						strokeWidth={2}
						strokeLinejoin="round"
					/>
				</g>
			)}
			{stones !== false &&
				g.stones.map((s) => {
					const c = STONE[s.seat]
					return (
						<g key={`${s.x},${s.y}`}>
							<circle cx={s.x} cy={s.y + 3} r={STONE_R} fill={c.shade} />
							{"ring" in c ? (
								<>
									<circle
										cx={s.x}
										cy={s.y}
										r={STONE_R - 2}
										fill={c.face}
										stroke={c.ring}
										strokeWidth={4.1}
									/>
									<circle cx={s.x} cy={s.y} r={4.1} fill={c.ring} />
								</>
							) : (
								<>
									<circle cx={s.x} cy={s.y} r={STONE_R} fill={c.face} />
									<ellipse
										cx={s.x - 5}
										cy={s.y - 7}
										rx={7.7}
										ry={4.2}
										fill="#FFFFFF"
										opacity={0.45}
									/>
								</>
							)}
							{s.king && (
								<polygon
									points={CROWN}
									transform={`translate(${s.x} ${s.y})`}
									fill="#FFD60A"
									stroke="#231A00"
									strokeWidth={2}
									strokeLinejoin="round"
								/>
							)}
						</g>
					)
				})}
		</svg>
	)
}
