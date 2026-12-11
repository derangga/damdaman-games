import type { AnimStep, BoardTheme, PointId, Renderer, StoneStyle } from "../renderer"

/** Plain data only, so structured clone carries it. */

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
	/** The canvas goes in the transfer list. */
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
	| { type: "frames"; id: number; count: number }
