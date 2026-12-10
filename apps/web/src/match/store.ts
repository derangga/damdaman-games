import { legalTurns, outcome } from "@damdaman/engine"
import type { PointId, Seat } from "@damdaman/engine"
import { Atom } from "effect/reactivity"
import type { AtomRegistry } from "effect/reactivity"
import { playSound } from "../audio/engine"
import type { Play } from "../audio/engine"
import { panOf } from "../audio/pan"
import { semitones } from "../audio/pitch"
import { historyCache } from "../history/cache"
import { moveEntry } from "./moves"
import type { MoveEntry } from "./moves"
import { MatchEvent } from "./types"
import type { RoomId } from "@damdaman/protocol"
import type { AnimStep, Connection, MatchResult, MatchSource, MatchView, Rejection } from "./types"

/** What only this client knows. `path` includes the start point. */
export type Local = {
	path: ReadonlyArray<PointId>
	queue: ReadonlyArray<AnimStep>
	rejection: Rejection | null
	pending: boolean // a turn or claim is sent and unanswered
}

const emptyLocal: Local = { path: [], queue: [], rejection: null, pending: false }

/** The last view from the source. Only source events change it. */
export const serverAtom = Atom.keepAlive(Atom.make<MatchView | null>(null))
export const localAtom = Atom.keepAlive(Atom.make<Local>(emptyLocal))
/** The room socket's state. Local play stays live. */
export const connectionAtom = Atom.keepAlive(Atom.make<Connection>({ kind: "live" }))
/**
 * The view the board has finished showing: the server view, held back while the queue animates.
 * The cards, the clock and the result follow this one, so nothing is told before the board has played it.
 */
export const settledAtom = Atom.keepAlive(Atom.make<MatchView | null>(null))
export const settledOutcomeAtom = Atom.readable((get) => {
	const settled = get(settledAtom)
	return settled ? outcome(settled.game) : null
})

/** The moves this client has seen since it connected, oldest first. A reload starts the list empty. */
export const movesAtom = Atom.keepAlive(Atom.make<ReadonlyArray<MoveEntry>>([]))

/** How the match ended, from `room:ended`. Null while it runs, and after a snapshot of a match that ended earlier. */
const roomResultAtom = Atom.keepAlive(Atom.make<MatchResult | null>(null))

/** When each seat's reconnect window closes, on this client's clock. Null: not away, or the deadline is not known. */
export const awayAtom = Atom.keepAlive(
	Atom.make<Readonly<Record<Seat, number | null>>>({ A: null, B: null }),
)

/** Who pressed Rematch and when the window closes, from `room:rematch_state`. `deadline` is epoch ms on this client's clock, null until the Room has said. */
export type Rematch = {
	readonly ready: ReadonlyArray<Seat>
	readonly deadline: number | null
	/** The Room said the window is over: a Back to lobby, or a late Rematch. */
	readonly closed: boolean
}
const noRematch: Rematch = { ready: [], deadline: null, closed: false }
export const rematchAtom = Atom.keepAlive(Atom.make<Rematch>(noRematch))
/** The room the rematch moved to, from `room:moved`. The screen follows it. */
export const movedAtom = Atom.keepAlive(Atom.make<RoomId | null>(null))

/** The match is over, but the Room's result never reached this client (it connected after the end). */
export type Over = { readonly kind: "over" }

/**
 * How the settled match ended, or null while it is on. The engine's verdict wins when there is one. Any other end
 * (timeout, disconnect, aborted, resign, draw by agreement) is the Room's `room:ended` result.
 */
export const settledResultAtom = Atom.readable((get): MatchResult | Over | null => {
	const verdict = get(settledOutcomeAtom)
	if (verdict !== null && verdict.kind !== "ongoing") {
		return verdict
	}
	// A room that closed (the window passed, or a player left) is as over as an ended one.
	const status = get(settledAtom)?.status
	return status === "ended" || status === "closed"
		? (get(roomResultAtom) ?? { kind: "over" })
		: null
})

/** Legal turns of the player to move, only while this client may move. */
const turnsAtom = Atom.readable((get) => {
	const server = get(serverAtom)
	return server?.status === "playing" && server.you === server.game.turn
		? legalTurns(server.game)
		: []
})

/** The board is animating, or the source has not answered the last turn or claim. */
export const inputBlockedAtom = Atom.readable((get) => {
	const { queue, pending } = get(localAtom)
	return queue.length > 0 || pending
})

export const selectedAtom = Atom.readable((get) => get(localAtom).path[0] ?? null)

const startsWith = (turn: ReadonlyArray<PointId>, path: ReadonlyArray<PointId>) =>
	path.every((point, i) => turn[i] === point)

/** The points the path can grow to, or the stones that can start while the path is empty. */
export const hintsAtom = Atom.readable((get): ReadonlyArray<PointId> => {
	if (get(inputBlockedAtom)) {
		return []
	}
	const { path } = get(localAtom)
	const next = get(turnsAtom).flatMap((turn) =>
		startsWith(turn.path, path) ? [turn.path[path.length]] : [],
	)
	return [...new Set(next.filter((point) => point !== undefined))]
})

export const canPlayAtom = Atom.readable((get) => {
	const { path } = get(localAtom)
	return (
		!get(inputBlockedAtom) &&
		get(turnsAtom).some((turn) => turn.path.length === path.length && startsWith(turn.path, path))
	)
})

export const canUndoAtom = Atom.readable(
	(get) => !get(inputBlockedAtom) && get(localAtom).path.length > 0,
)

/** The other seat missed a capture and this player may claim DAM. */
export const damLitAtom = Atom.readable((get) => {
	const server = get(serverAtom)
	const dam = server?.game.pendingDam
	return (
		!get(inputBlockedAtom) &&
		server?.status === "playing" &&
		server.you === server.game.turn &&
		!!dam &&
		dam.against !== server.you
	)
})

export const outcomeAtom = Atom.readable((get) => {
	const server = get(serverAtom)
	return server ? outcome(server.game) : null
})

/**
 * Wires the store to a source. Returns the actions the screen calls. `sound.bottom` is the seat at the bottom of the
 * board, which pans the sounds: without it, the player's own seat.
 */
export const connectMatch = (
	registry: AtomRegistry.AtomRegistry,
	source: MatchSource,
	sound: { bottom?: Seat; play?: Play } = {},
) => {
	const { play = playSound } = sound
	const setLocal = (f: (local: Local) => Local) => registry.update(localAtom, f)

	/** Select or Invalid at `point`. A longer path plays Select higher: one semitone for each point after the start. */
	const cue = (name: "select" | "invalid", point: PointId | undefined, steps = 0) => {
		const server = registry.get(serverAtom)
		play(name, {
			pan: server && point ? panOf(server.setup.rules.mode, sound.bottom ?? server.you, point) : 0,
			rate: semitones(steps),
		})
	}

	/** The view changed with nothing to animate. The settled view follows now unless the queue is still playing. */
	const showNow = (view: MatchView) => {
		registry.set(serverAtom, view)
		if (registry.get(localAtom).queue.length === 0) {
			registry.set(settledAtom, view)
		}
	}

	const onEvent = MatchEvent.$match({
		snapshot: ({ view }) => {
			// A match that ended while the player was away sends no `ended`, only a snapshot of the ended room.
			if (view.status === "ended" || view.status === "closed") {
				historyCache.markStale()
			}
			registry.set(serverAtom, view)
			registry.set(settledAtom, view)
			registry.set(localAtom, emptyLocal)
		},
		played: ({ view, step }) => {
			registry.set(serverAtom, view)
			registry.update(movesAtom, (moves) => [
				...moves,
				moveEntry(moves.length + 1, step, view.game),
			])
			setLocal((local) => ({
				path: [],
				queue: [...local.queue, step],
				rejection: null,
				pending: false,
			}))
		},
		// The path and the queue stay. The settled view follows now unless the queue is still playing.
		updated: ({ view }) => showNow(view),
		presence: ({ view, seat, reconnectDeadline }) => {
			showNow(view)
			registry.update(awayAtom, (away) => ({ ...away, [seat]: reconnectDeadline }))
		},
		ended: ({ view, result }) => {
			// The cached history pages miss this match now, so History loads again on its next visit.
			historyCache.markStale()
			registry.set(roomResultAtom, result)
			showNow(view)
		},
		rematch: ({ ready, deadline, closed }) =>
			registry.update(rematchAtom, (held) => ({ ready, deadline, closed: held.closed || closed })),
		moved: ({ roomId }) => registry.set(movedAtom, roomId),
		rematchClosed: () => registry.update(rematchAtom, (held) => ({ ...held, closed: true })),
		// The path stays, so the player can fix it.
		rejected: ({ error }) => {
			cue("invalid", registry.get(localAtom).path.at(-1))
			setLocal((local) => ({ ...local, rejection: error, pending: false }))
		},
		connection: ({ state }) => registry.set(connectionAtom, state),
	})
	registry.set(serverAtom, null)
	registry.set(settledAtom, null)
	registry.set(localAtom, emptyLocal)
	registry.set(connectionAtom, { kind: "live" })
	registry.set(roomResultAtom, null)
	registry.set(awayAtom, { A: null, B: null })
	registry.set(movesAtom, [])
	registry.set(rematchAtom, noRematch)
	registry.set(movedAtom, null)
	const unsubscribe = source.subscribe(onEvent)

	const setPath = (path: ReadonlyArray<PointId>) =>
		setLocal((local) => ({ ...local, path, rejection: null }))

	return {
		/** Taps a point: starts a path, grows it, or drops a lone start point. */
		tap: (point: PointId) => {
			const { path } = registry.get(localAtom)
			if (registry.get(inputBlockedAtom)) {
				return
			}
			if (registry.get(hintsAtom).includes(point)) {
				cue("select", point, path.length)
				return setPath([...path, point])
			}
			// Nothing is lifted, so there is no stone to shake.
			if (path.length === 0) {
				return
			}
			if (path.length === 1) {
				if (point === path[0]) {
					return setPath([])
				}
				// Another stone that can move replaces the lone start point.
				if (registry.get(turnsAtom).some((turn) => turn.path[0] === point)) {
					cue("select", point)
					return setPath([point])
				}
			}
			cue("invalid", path.at(-1))
		},
		undo: () => {
			if (registry.get(canUndoAtom)) {
				const path = registry.get(localAtom).path.slice(0, -1)
				// Dropping the start point puts the stone down, which is silent. A landing point plays Select one lower.
				if (path.length > 0) {
					cue("select", path.at(-1), path.length - 1)
				}
				setPath(path)
			}
		},
		play: () => {
			if (!registry.get(canPlayAtom)) {
				return
			}
			setLocal((local) => ({ ...local, pending: true }))
			source.submitTurn(registry.get(localAtom).path)
		},
		/** Removes the named stones with a DAM claim. */
		claim: (points: ReadonlyArray<PointId>) => {
			if (!registry.get(damLitAtom)) {
				return
			}
			setLocal((local) => ({ ...local, pending: true }))
			source.claimDam(points)
		},
		/** The board finished playing the first step of the queue. */
		stepDone: () => {
			setLocal((local) => ({ ...local, queue: local.queue.slice(1) }))
			if (registry.get(localAtom).queue.length === 0) {
				registry.set(settledAtom, registry.get(serverAtom))
			}
		},
		resign: () => source.resign(),
		offerDraw: () => source.offerDraw(),
		answerDraw: (accept: boolean) => source.answerDraw(accept),
		present: () => source.present(),
		/** Presses Rematch. */
		rematch: () => source.rematch(),
		/** Back to lobby. The caller leaves the screen. */
		leave: () => source.leave(),
		dispose: unsubscribe,
	}
}

export type MatchActions = ReturnType<typeof connectMatch>
