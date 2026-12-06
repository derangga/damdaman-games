import type { Seat } from "../renderer"

/** You are always white with a navy ring, the opponent always solid red, whichever seat each holds. */
export const stoneLook = (seat: Seat, you: Seat) => (seat === you ? "you" : "opponent")
export type Look = ReturnType<typeof stoneLook>

export const SUN = "#FFD60A"
export const STONE_R = 0.34 // of a grid step
export const LOOK = {
	you: { shadow: "#B9C6DC", crown: SUN, crownEdge: "#B38F00" },
	opponent: { shadow: "#9E2414", crown: "#FFFFFF", crownEdge: "#9E2414" },
}

/**
 * The cell of a stone's look in the WebGL2 look atlas, a 2x2 grid read row by row: 0 you, 1 opponent, and 2 or 3 for
 * the same two as kings. This is the one place the encoding is written. The stone shader decodes it with mod and floor.
 */
export const tileOf = (seat: Seat, you: Seat, king: boolean) =>
	(stoneLook(seat, you) === "you" ? 0 : 1) + (king ? 2 : 0)
export const TILES = 4
export type TileLook = { look: Look; king: boolean }
export const tileLook = (tile: number): TileLook => ({
	look: tile % 2 === 0 ? "you" : "opponent",
	king: tile >= 2,
})

/** How one stone differs from resting on its point. */
export type Fx = {
	alpha?: number
	scale?: number
	/** CSS pixels the stone floats above its shadow. */
	rise?: number
	/** The turn-yellow ring of a selected stone, 0..1. */
	ring?: number
}
