import { applyTurn, claimDam, initialState, outcome, presetRules } from "@damdaman/engine"
import type { PointId, Seat } from "@damdaman/engine"
import type { MatchEvent, MatchSetup, MatchSource, MatchView, PlayerCard } from "./types"

/** Klasik with 16 stones, the preset the lobby offers first. */
export const defaultSetup: MatchSetup = { rules: presetRules("klasik", 16), preset: "klasik" }

const card = (seat: Seat): PlayerCard => ({
	userId: `local-${seat}`,
	name: `Player ${seat}`,
	avatarUrl: null,
	connected: true,
})

/** Two players on one device. Stands in for the Room: `you` is always the player to move. */
export const localSource = (setup: MatchSetup, first: Seat): MatchSource => {
	let game = initialState(setup.rules, first)
	let seq = 0
	const listeners = new Set<(event: MatchEvent) => void>()
	const emit = (event: MatchEvent) => listeners.forEach((listener) => listener(event))

	const view = (): MatchView => ({
		seq,
		roomId: "local",
		setup,
		seats: { A: card("A"), B: card("B") },
		you: game.turn,
		game,
		turnDeadline: Number.POSITIVE_INFINITY, // no clock in local play
		serverNow: Date.now(),
		drawOffer: null,
		status: outcome(game).kind === "ongoing" ? "playing" : "ended",
	})

	return {
		subscribe: (onEvent) => {
			listeners.add(onEvent)
			onEvent({ _tag: "snapshot", view: view() })
			return () => void listeners.delete(onEvent)
		},
		submitTurn: (path: ReadonlyArray<PointId>) => {
			if (outcome(game).kind !== "ongoing")
				return emit({ _tag: "rejected", error: { _tag: "NotPlaying", status: "ended" } })
			const seat = game.turn
			const result = applyTurn(game, { seat, path })
			if (!result.ok) {
				return emit({
					_tag: "rejected",
					error: { _tag: "IllegalTurn", reason: result.error.reason },
				})
			}
			game = result.value.state
			seq += 1
			const { captured, promoted } = result.value
			emit({ _tag: "played", view: view(), step: { kind: "turn", seat, path, captured, promoted } })
		},
		claimDam: (points: ReadonlyArray<PointId>) => {
			if (outcome(game).kind !== "ongoing")
				return emit({ _tag: "rejected", error: { _tag: "NotPlaying", status: "ended" } })
			const seat = game.turn
			const result = claimDam(game, seat, points)
			if (!result.ok) {
				return emit({
					_tag: "rejected",
					error: { _tag: "IllegalDam", reason: result.error.reason },
				})
			}
			game = result.value
			seq += 1
			emit({ _tag: "played", view: view(), step: { kind: "dam", seat, points } })
		},
	}
}
