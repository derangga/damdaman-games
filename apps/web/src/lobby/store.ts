import { RegistryContext, useAtomValue } from "@effect/atom-solid"
import { ClientMsg, ServerMsg } from "@damdaman/protocol"
import type {
	InviteClosedReason,
	InviteId,
	InviteIn,
	InviteOut,
	MatchSetup,
	Mode,
	PlayerCard,
	PresetName,
	RoomId,
	UserId,
	UserStatus,
} from "@damdaman/protocol"
import { Atom } from "effect/reactivity"
import type { AtomRegistry } from "effect/reactivity"
import { onSettled, useContext } from "solid-js"
import type { Accessor } from "solid-js"
import { mutedAtom, playInviteSound } from "../audio/sound"
import { lobbySource } from "../net/lobby-socket"
import type { LobbyConnection, LobbyEvent, LobbySource } from "../net/lobby-socket"

/** Something to tell the player once. `mine` is true when the closed invite is the one this player sent. */
export type LobbyNotice =
	| {
			readonly kind: "closed"
			readonly inviteId: InviteId
			readonly reason: InviteClosedReason
			readonly mine: boolean
	  }
	| { readonly kind: "error"; readonly tag: string; readonly message: string }

export type LobbyState = {
	readonly connection: LobbyConnection
	readonly status: UserStatus
	readonly invitesIn: ReadonlyArray<InviteIn>
	readonly inviteOut: InviteOut | null
	readonly notice: LobbyNotice | null
	readonly matchFound: { readonly roomId: RoomId; readonly opponent: PlayerCard } | null
	/** Counts the reasons to fetch the friend list again: `friends:changed`, and a socket that came back. The Friends screen watches it. */
	readonly friendsVersion: number
}

export type LobbyActions = {
	readonly joinQueue: (mode: Mode, preset: PresetName) => void
	readonly leaveQueue: () => void
	readonly sendInvite: (to: UserId, setup: MatchSetup) => void
	readonly cancelInvite: (inviteId: InviteId) => void
	readonly acceptInvite: (inviteId: InviteId) => void
	readonly declineInvite: (inviteId: InviteId) => void
	readonly dismissNotice: () => void
	/** Clears `matchFound` once the screen has moved to the match. */
	readonly clearMatchFound: () => void
}

const initial: LobbyState = {
	connection: "connecting",
	status: "idle",
	invitesIn: [],
	inviteOut: null,
	notice: null,
	matchFound: null,
	friendsVersion: 0,
}

export const lobbyAtom = Atom.keepAlive(Atom.make<LobbyState>(initial))

const msg = ClientMsg.cases

/**
 * Wires the store to a source. Returns the actions the screen calls. `lobby:status` is the server's whole truth
 * and follows every change, so the other messages only have to be right until it arrives.
 */
export const connectLobby = (registry: AtomRegistry.AtomRegistry, source: LobbySource) => {
	const update = (f: (state: LobbyState) => LobbyState) => registry.update(lobbyAtom, f)
	const state = () => registry.get(lobbyAtom)
	// The invite this tab asked to cancel. The server also closes an invite as `cancelled` when the room fails to start, and that one must still be told.
	let cancelling: InviteId | null = null

	const fold = (message: ServerMsg) =>
		ServerMsg.matchOrElse(
			message,
			{
				"lobby:status": ({ status, invitesIn, inviteOut }) =>
					update((s) => ({ ...s, status, invitesIn, inviteOut })),
				"invite:received": ({ inviteId, from, setup, expiresAt }) => {
					const invite: InviteIn = { inviteId, from, setup, expiresAt }
					const known = state().invitesIn.some((i) => i.inviteId === inviteId)
					update((s) => ({
						...s,
						invitesIn: known
							? s.invitesIn.map((i) => (i.inviteId === inviteId ? invite : i))
							: [...s.invitesIn, invite],
					}))
					// A repeated delivery is not a new invite.
					if (!known) {
						playInviteSound(registry.get(mutedAtom))
					}
				},
				"invite:closed": ({ inviteId, reason }) =>
					update((s) => {
						const mine = s.inviteOut?.inviteId === inviteId
						return {
							...s,
							invitesIn: s.invitesIn.filter((i) => i.inviteId !== inviteId),
							inviteOut: mine ? null : s.inviteOut,
							// The player pressed Cancel here: the card going away says enough.
							notice:
								mine && reason === "cancelled" && inviteId === cancelling
									? s.notice
									: { kind: "closed", inviteId, reason, mine },
						}
					}),
				"match:found": ({ roomId, opponent }) =>
					update((s) => ({ ...s, matchFound: { roomId, opponent } })),
				"friends:changed": () => update((s) => ({ ...s, friendsVersion: s.friendsVersion + 1 })),
				error: ({ tag, message }) =>
					update((s) => ({ ...s, notice: { kind: "error", tag, message } })),
			},
			// Room messages do not come on this socket.
			() => undefined,
		)

	// A `friends:changed` sent while the socket was down is lost, so a socket that comes back asks for a fetch too.
	let wasLive = false
	const onEvent = (event: LobbyEvent) => {
		if (event.kind === "message") {
			return fold(event.msg)
		}
		const back = event.state === "live" && wasLive
		wasLive = wasLive || event.state === "live"
		update((s) => ({
			...s,
			connection: event.state,
			friendsVersion: back ? s.friendsVersion + 1 : s.friendsVersion,
		}))
	}

	registry.set(lobbyAtom, initial)
	const unsubscribe = source.subscribe(onEvent)

	const actions: LobbyActions = {
		joinQueue: (mode, preset) => source.send(msg["queue:join"].make({ mode, preset })),
		leaveQueue: () => source.send(msg["queue:leave"].make({})),
		sendInvite: (to, setup) => source.send(msg["invite:send"].make({ to, setup })),
		cancelInvite: (inviteId) => {
			cancelling = inviteId
			source.send(msg["invite:cancel"].make({ inviteId }))
		},
		acceptInvite: (inviteId) => source.send(msg["invite:accept"].make({ inviteId })),
		declineInvite: (inviteId) => source.send(msg["invite:decline"].make({ inviteId })),
		dismissNotice: () => update((s) => ({ ...s, notice: null })),
		clearMatchFound: () => update((s) => ({ ...s, matchFound: null })),
	}
	return {
		actions,
		dispose: () => {
			unsubscribe()
			registry.set(lobbyAtom, initial)
		},
	}
}

type Shared = {
	readonly registry: AtomRegistry.AtomRegistry
	readonly actions: LobbyActions
	readonly dispose: () => void
}
let shared: Shared | null = null

/**
 * Opens the app's one lobby connection unless a live one exists. Safe to call twice (StrictMode) and from every lobby
 * screen. A different registry (a hot reload) or a connection that stopped for good (1008, signed out) is replaced,
 * so the next screen after a new sign-in gets a fresh socket. A `limited` one stays, because every new socket counts
 * against the limit: the player reloads the page instead.
 */
export const openLobby = (
	registry: AtomRegistry.AtomRegistry,
	source: () => LobbySource = lobbySource,
): void => {
	if (shared?.registry === registry && registry.get(lobbyAtom).connection !== "closed") {
		return
	}
	shared?.dispose()
	shared = { registry, ...connectLobby(registry, source()) }
}

/** Closes the lobby socket and clears its state. Sign-out calls it. The next lobby screen opens a new one. */
export const disconnectLobby = (): void => {
	shared?.dispose()
	shared = null
}

/** The actions of whichever connection is open. They do nothing before `openLobby`, and keep working across a reopen. */
export const lobbyActions: LobbyActions = {
	joinQueue: (mode, preset) => shared?.actions.joinQueue(mode, preset),
	leaveQueue: () => shared?.actions.leaveQueue(),
	sendInvite: (to, setup) => shared?.actions.sendInvite(to, setup),
	cancelInvite: (inviteId) => shared?.actions.cancelInvite(inviteId),
	acceptInvite: (inviteId) => shared?.actions.acceptInvite(inviteId),
	declineInvite: (inviteId) => shared?.actions.declineInvite(inviteId),
	dismissNotice: () => shared?.actions.dismissNotice(),
	clearMatchFound: () => shared?.actions.clearMatchFound(),
}

export type Lobby = { readonly state: Accessor<LobbyState>; readonly actions: LobbyActions }

/**
 * Opens the lobby socket when the first lobby screen mounts and returns the actions. There is no cleanup on
 * unmount: the socket stays open across lobby screens and through a match, as the design says, and closes with
 * `disconnectLobby`. Closing it on the last unmount would reopen it on the way back from a match, and the server
 * resends `match:found` to a socket that connects while the player is still `in_match`.
 */
export const useLobby = (): Lobby => {
	const registry = useContext(RegistryContext)
	onSettled(() => openLobby(registry))
	return { state: useAtomValue(() => lobbyAtom), actions: lobbyActions }
}
