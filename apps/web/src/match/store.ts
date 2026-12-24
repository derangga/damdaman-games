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
import type { RoomId, Title } from "@damdaman/protocol"
import type { AnimStep, Connection, MatchResult, MatchSource, MatchView, Rejection } from "./types"

export type Local = {
	path: ReadonlyArray<PointId>
	queue: ReadonlyArray<AnimStep>
	rejection: Rejection | null
	pending: boolean
}

const emptyLocal: Local = { path: [], queue: [], rejection: null, pending: false }

/** Only source events change it. */
export const serverAtom = Atom.keepAlive(Atom.make<MatchView | null>(null))
export const localAtom = Atom.keepAlive(Atom.make<Local>(emptyLocal))
export const connectionAtom = Atom.keepAlive(Atom.make<Connection>({ kind: "live" }))
/** The server view, held back while the board animates, so no card or result gets ahead of the board. */
export const settledAtom = Atom.keepAlive(Atom.make<MatchView | null>(null))
export const settledOutcomeAtom = Atom.readable((get) => {
	const settled = get(settledAtom)
	return settled ? outcome(settled.game) : null
})

export const movesAtom = Atom.keepAlive(Atom.make<ReadonlyArray<MoveEntry>>([]))

const roomResultAtom = Atom.keepAlive(Atom.make<MatchResult | null>(null))

export const awayAtom = Atom.keepAlive(
	Atom.make<Readonly<Record<Seat, number | null>>>({ A: null, B: null }),
)

export type Rematch = {
	readonly ready: ReadonlyArray<Seat>
	readonly deadline: number | null
	readonly closed: boolean
}
const noRematch: Rematch = { ready: [], deadline: null, closed: false }
export const rematchAtom = Atom.keepAlive(Atom.make<Rematch>(noRematch))
export const movedAtom = Atom.keepAlive(Atom.make<RoomId | null>(null))
export const newTitlesAtom = Atom.keepAlive(Atom.make<ReadonlyArray<Title>>([]))

/** This client connected after the end, so the Room's result never reached it. */
export type Over = { readonly kind: "over" }

export const settledResultAtom = Atom.readable((get): MatchResult | Over | null => {
	const verdict = get(settledOutcomeAtom)
	if (verdict !== null && verdict.kind !== "ongoing") {
		return verdict
	}
	const status = get(settledAtom)?.status
	return status === "ended" || status === "closed"
		? (get(roomResultAtom) ?? { kind: "over" })
		: null
})

const turnsAtom = Atom.readable((get) => {
	const server = get(serverAtom)
	return server?.status === "playing" && server.you === server.game.turn
		? legalTurns(server.game)
		: []
})

export const inputBlockedAtom = Atom.readable((get) => {
	const { queue, pending } = get(localAtom)
	return queue.length > 0 || pending
})

export const selectedAtom = Atom.readable((get) => get(localAtom).path[0] ?? null)

const startsWith = (turn: ReadonlyArray<PointId>, path: ReadonlyArray<PointId>) =>
	path.every((point, i) => turn[i] === point)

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

export const connectMatch = (
	registry: AtomRegistry.AtomRegistry,
	source: MatchSource,
	sound: { bottom?: Seat; play?: Play } = {},
) => {
	const { play = playSound } = sound
	const setLocal = (f: (local: Local) => Local) => registry.update(localAtom, f)

	const cue = (name: "select" | "invalid", point: PointId | undefined, steps = 0) => {
		const server = registry.get(serverAtom)
		play(name, {
			pan: server && point ? panOf(server.setup.rules.mode, sound.bottom ?? server.you, point) : 0,
			rate: semitones(steps),
		})
	}

	const showNow = (view: MatchView) => {
		registry.set(serverAtom, view)
		if (registry.get(localAtom).queue.length === 0) {
			registry.set(settledAtom, view)
		}
	}

	const onEvent = MatchEvent.$match({
		snapshot: ({ view }) => {
			// A match that ended while the player was away sends no `ended`, only this snapshot.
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
		updated: ({ view }) => showNow(view),
		presence: ({ view, seat, reconnectDeadline }) => {
			showNow(view)
			registry.update(awayAtom, (away) => ({ ...away, [seat]: reconnectDeadline }))
		},
		ended: ({ view, result }) => {
			historyCache.markStale()
			registry.set(roomResultAtom, result)
			showNow(view)
		},
		rematch: ({ ready, deadline, closed }) =>
			registry.update(rematchAtom, (held) => ({ ready, deadline, closed: held.closed || closed })),
		moved: ({ roomId }) => registry.set(movedAtom, roomId),
		rematchClosed: () => registry.update(rematchAtom, (held) => ({ ...held, closed: true })),
		titles: ({ unlocked }) => registry.set(newTitlesAtom, unlocked),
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
	registry.set(newTitlesAtom, [])
	const unsubscribe = source.subscribe(onEvent)

	const setPath = (path: ReadonlyArray<PointId>) =>
		setLocal((local) => ({ ...local, path, rejection: null }))

	return {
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
		claim: (points: ReadonlyArray<PointId>) => {
			if (!registry.get(damLitAtom)) {
				return
			}
			setLocal((local) => ({ ...local, pending: true }))
			source.claimDam(points)
		},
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
		rematch: () => source.rematch(),
		leave: () => source.leave(),
		dispose: unsubscribe,
	}
}

export type MatchActions = ReturnType<typeof connectMatch>
