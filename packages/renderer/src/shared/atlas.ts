import { drawStone } from "../canvas2d/draw"
import { newCanvas } from "./canvas"
import type { AnyCanvas } from "./canvas"
import type { Layout } from "./layout"
import { STONE_R, TILES, tileLook } from "./look"
import type { ResolvedStyle } from "./style"

export const TILE = 192 // pixels per cell of the look atlas

/** The stone seen from above in each look, painted by the Canvas 2D `drawStone`: you, opponent, you king, opponent king. */
export const paintAtlas = (style: ResolvedStyle): AnyCanvas => {
	const atlas = newCanvas(TILE * 2, TILE * 2)
	const c = atlas.getContext("2d")
	if (!c) {
		throw new Error("Canvas 2D is not available")
	}
	const base = TILE * 0.47
	// drawStone reads only the scale of a layout.
	const l: Layout = {
		scale: base / STONE_R,
		positions: new Map(),
		frame: { x: 0, y: 0, w: 0, h: 0, radius: 0, depth: 0 },
		triangles: [],
	}
	for (let tile = 0; tile < TILES; tile++) {
		const [x, y] = [(tile % 2) * TILE, Math.floor(tile / 2) * TILE]
		c.save()
		c.beginPath()
		c.rect(x, y, TILE, TILE)
		c.clip()
		const { look, king } = tileLook(tile)
		// With you as "B", seat B has the you look and seat A the opponent look.
		const seat = look === "you" ? "B" : "A"
		drawStone(c, l, { seat, king }, { x: x + TILE / 2, y: y + TILE / 2 }, "B", {}, style)
		c.restore()
	}
	return atlas
}
