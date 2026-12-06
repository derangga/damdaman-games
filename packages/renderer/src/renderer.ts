/** The renderer's own types. It imports nothing from the workspace, so these mirror the engine's by shape. */
export type PointId = string // "x,y" on the board grid, for example "2,4"
export type Seat = "A" | "B"
export type BoardTheme = "toy" | "kite" | "cement" | "teak" | "sand" | "terrazzo"
/** Random is Glossy or Paper, drawn once per `setBoard` and kept for the match. */
export type StoneStyle = "glossy" | "paper" | "random"

export type BoardData = {
	points: ReadonlyArray<PointId>
	lines: ReadonlyArray<ReadonlyArray<PointId>>
}
export type StoneInstance = { point: PointId; seat: Seat; king: boolean }
/**
 * One move: the stone at `path[0]` ends on the last point and the `captured` points empty.
 * A step with no path (a DAM claim) only removes the `captured` stones.
 */
export type AnimStep = { path: ReadonlyArray<PointId>; captured: ReadonlyArray<PointId> }

export interface Renderer {
	/** The renderer sizes its pixel buffer from `Backend.resize`. Until the first one it draws nothing. */
	init(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<void>
	setBoard(board: BoardData): void
	/** The old board crossfades to the new one over 200 ms, at once with reduced motion. Local to this renderer. */
	setBoardTheme(theme: BoardTheme): void
	setStoneStyle(style: StoneStyle): void
	/** With reduced motion every slide and hop is a 120 ms crossfade. Takes effect from the next `animate`. */
	setReducedMotion(on: boolean): void
	/** The seat's side goes at the bottom of the screen. */
	setOrientation(you: Seat): void
	updateStones(stones: ReadonlyArray<StoneInstance>): void
	showPath(path: ReadonlyArray<PointId>, hints: ReadonlyArray<PointId>): void
	animate(steps: ReadonlyArray<AnimStep>): Promise<void>
	/** x and y are CSS pixels from the canvas's top left corner. Resolves to `null` for a miss. */
	pick(x: number, y: number): Promise<PointId | null>
	dispose(): void
}

/** A renderer that draws on one canvas and is told its size by the caller, which observes it. */
export interface Backend extends Renderer {
	/** The canvas's CSS content size and device pixel ratio. The backend sizes its pixel buffer to width*dpr by height*dpr and redraws. */
	resize(width: number, height: number, dpr: number): void
}
