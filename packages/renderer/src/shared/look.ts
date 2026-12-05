import type { Seat } from "../renderer"

/** You are always white with a navy ring, the opponent always solid red, whichever seat each holds. */
export const stoneLook = (seat: Seat, you: Seat) => (seat === you ? "you" : "opponent")
