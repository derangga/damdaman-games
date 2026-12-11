import type { InviteId } from "@damdaman/protocol"
import { Atom } from "effect/reactivity"

/** The server shows `accepting` as `invited`, so the status alone cannot tell the buttons to wait. */
export const acceptingAtom = Atom.keepAlive(Atom.make<InviteId | null>(null))
