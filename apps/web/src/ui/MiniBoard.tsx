import type { Mode } from "@damdaman/engine"
import { THEMES } from "@damdaman/renderer"
import type { BoardTheme } from "@damdaman/renderer"
import { frameRects, miniBoardGeometry, STEP, STONE, STONE_R } from "./mini-board"
import "./mini-board.css"

type Props = {
	mode: Mode
	theme: BoardTheme
	/** Draws the starting stones. */
	stones?: boolean
	className?: string
}

/** A small, decorative picture of a board in a theme's colours. Texture, grain and light strokes are left out. */
export const MiniBoard = ({ mode, theme, stones = false, className }: Props) => {
	const { frame, edge, triangle, line } = THEMES[theme]
	const g = miniBoardGeometry(mode)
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
			{stones &&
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
						</g>
					)
				})}
		</svg>
	)
}
