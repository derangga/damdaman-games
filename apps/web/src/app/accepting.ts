import type { InviteId } from "@damdaman/protocol"
import { Atom } from "effect/reactivity"

/**
 * The invite this player just accepted. The server shows `accepting` as `invited`, so the status alone cannot
 * tell the buttons to wait. LobbyWatcher clears it when the status changes or a notice arrives.
 */
export const acceptingAtom = Atom.keepAlive(Atom.make<InviteId | null>(null))
