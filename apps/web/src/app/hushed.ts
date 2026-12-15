import type { Route } from "./router"

/** The screens with no menu sounds and no music: the sign-in page and the two games. */
export const hushed: ReadonlySet<Route> = new Set(["landing", "match", "tutorial"])
