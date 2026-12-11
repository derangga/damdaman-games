import type { Seat } from "../renderer"

export const stoneLook = (seat: Seat, you: Seat) => (seat === you ? "you" : "opponent")
export type Look = ReturnType<typeof stoneLook>

export const SUN = "#FFD60A"
export const STONE_R = 0.34 // of a grid step
export const LOOK = {
	you: { crown: SUN, crownEdge: "#B38F00" },
	opponent: { crown: "#FFFFFF", crownEdge: "#9E2414" },
}

/** The stone's cell in the 2x2 look atlas: +1 opponent, +2 king. Both stone shaders decode this. */
export const tileOf = (seat: Seat, you: Seat, king: boolean) =>
	(stoneLook(seat, you) === "you" ? 0 : 1) + (king ? 2 : 0)
export const TILES = 4
export type TileLook = { look: Look; king: boolean }
export const tileLook = (tile: number): TileLook => ({
	look: tile % 2 === 0 ? "you" : "opponent",
	king: tile >= 2,
})

export type Fx = {
	alpha?: number
	scale?: number
	rise?: number
	ring?: number
}
