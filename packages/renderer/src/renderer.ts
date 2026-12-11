/** These mirror the engine's types by shape: the renderer imports nothing from the workspace. */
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
/** A step with no path (a DAM claim) only removes the `captured` stones. */
export type AnimStep = { path: ReadonlyArray<PointId>; captured: ReadonlyArray<PointId> }

export interface Renderer {
	/** Draws nothing until the first `Backend.resize`. */
	init(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<void>
	setBoard(board: BoardData): void
	setBoardTheme(theme: BoardTheme): void
	setStoneStyle(style: StoneStyle): void
	/** With reduced motion every slide and hop is a 120 ms crossfade. Takes effect from the next `animate`. */
	setReducedMotion(on: boolean): void
	setOrientation(you: Seat): void
	updateStones(stones: ReadonlyArray<StoneInstance>): void
	showPath(path: ReadonlyArray<PointId>, hints: ReadonlyArray<PointId>): void
	animate(steps: ReadonlyArray<AnimStep>): Promise<void>
	/** x and y are CSS pixels from the canvas's top left corner. Resolves to `null` for a miss. */
	pick(x: number, y: number): Promise<PointId | null>
	dispose(): void
}

export interface Backend extends Renderer {
	/** CSS pixels. The pixel buffer is sized to width*dpr by height*dpr. */
	resize(width: number, height: number, dpr: number): void
}
