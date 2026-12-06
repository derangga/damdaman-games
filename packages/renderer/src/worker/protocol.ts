import type { AnimStep, BoardTheme, PointId, Renderer, StoneStyle } from "../renderer"

/** The messages between the page and the render worker. Plain data only, so structured clone carries them. */

/** The `Renderer` methods that return nothing, each with its arguments. */
type VoidMethod =
	| "setBoard"
	| "setBoardTheme"
	| "setStoneStyle"
	| "setReducedMotion"
	| "setOrientation"
	| "updateStones"
	| "showPath"
export type CallMessage = {
	[M in VoidMethod]: { type: "call"; method: M; args: Parameters<Renderer[M]> }
}[VoidMethod]

export type ToWorker =
	/** The canvas goes in the transfer list. The theme and style are set on the backend before its `init`. */
	| { type: "init"; canvas: OffscreenCanvas; theme: BoardTheme; style: StoneStyle }
	| { type: "resize"; width: number; height: number; dpr: number }
	| CallMessage
	| { type: "animate"; id: number; steps: ReadonlyArray<AnimStep> }
	| { type: "pick"; id: number; x: number; y: number }
	| { type: "frames"; id: number }
	| { type: "dispose" }

export type ToMain =
	| { type: "ready" }
	| { type: "failed"; message: string }
	| { type: "animated"; id: number }
	| { type: "picked"; id: number; point: PointId | null }
	/** How many animation frames the worker has run since it started. */
	| { type: "frames"; id: number; count: number }
