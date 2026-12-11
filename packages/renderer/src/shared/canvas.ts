export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas
export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export const newCanvas = (width = 1, height = 1): AnyCanvas => {
	if (typeof OffscreenCanvas !== "undefined") {
		return new OffscreenCanvas(width, height)
	}
	const canvas = document.createElement("canvas")
	canvas.width = width
	canvas.height = height
	return canvas
}
