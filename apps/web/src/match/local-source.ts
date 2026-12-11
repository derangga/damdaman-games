import { applyTurn, claimDam, initialState, outcome, presetRules } from "@damdaman/engine"
import type { GameState, PointId, Seat } from "@damdaman/engine"
import { IllegalDam, IllegalTurn, NotPlaying, RoomId, UserId } from "@damdaman/protocol"
import type { MatchStats } from "@damdaman/protocol"
import { bumpStats } from "./stats"
import { MatchEvent } from "./types"
import type { MatchSetup, MatchSource, MatchView, PlayerCard } from "./types"

export const defaultSetup: MatchSetup = { rules: presetRules("klasik", 16), preset: "klasik" }

const card = (seat: Seat): PlayerCard => ({
	// Fixture ids with the real shape: `us_` and 26 base32 characters.
	userId: UserId.make(`us_${seat.toLowerCase().repeat(26)}`),
	name: `Player ${seat}`,
	avatarUrl: null,
	connected: true,
})

export const localSource = (setup: MatchSetup, first: Seat, start?: GameState): MatchSource => {
	let game = start ?? initialState(setup.rules, first)
	let seq = 0
	const startedAt = Date.now()
	let stats: MatchStats = { kings: { A: 0, B: 0 }, dams: { A: 0, B: 0 } }
	const listeners = new Set<(event: MatchEvent) => void>()
	const emit = (event: MatchEvent) => listeners.forEach((listener) => listener(event))

	const view = (): MatchView => ({
		seq,
		roomId: RoomId.make(`rm_${"l".repeat(26)}`),
		setup,
		seats: { A: card("A"), B: card("B") },
		you: game.turn,
		game,
		turnDeadline: Number.POSITIVE_INFINITY,
		serverNow: Date.now(),
		banks: { A: 0, B: 0 },
		afkDeadline: null,
		drawOffer: null,
		status: outcome(game).kind === "ongoing" ? "playing" : "ended",
		stats,
		startedAt,
	})

	return {
		subscribe: (onEvent) => {
			listeners.add(onEvent)
			onEvent(MatchEvent.snapshot({ view: view() }))
			return () => void listeners.delete(onEvent)
		},
		// One device has no one to rematch, draw with or wait for, so these do nothing.
		rematch: () => undefined,
		leave: () => undefined,
		resign: () => undefined,
		offerDraw: () => undefined,
		answerDraw: () => undefined,
		present: () => undefined,
		submitTurn: (path: ReadonlyArray<PointId>) => {
			if (outcome(game).kind !== "ongoing") {
				return emit(MatchEvent.rejected({ error: new NotPlaying({ status: "ended" }) }))
			}
			const seat = game.turn
			const result = applyTurn(game, { seat, path })
			if (!result.ok) {
				return emit(
					MatchEvent.rejected({ error: new IllegalTurn({ reason: result.error.reason }) }),
				)
			}
			game = result.value.state
			seq += 1
			const { captured, promoted } = result.value
			if (promoted) {
				stats = bumpStats(stats, "kings", seat)
			}
			emit(
				MatchEvent.played({ view: view(), step: { kind: "turn", seat, path, captured, promoted } }),
			)
		},
		claimDam: (points: ReadonlyArray<PointId>) => {
			if (outcome(game).kind !== "ongoing") {
				return emit(MatchEvent.rejected({ error: new NotPlaying({ status: "ended" }) }))
			}
			const seat = game.turn
			const result = claimDam(game, seat, points)
			if (!result.ok) {
				return emit(MatchEvent.rejected({ error: new IllegalDam({ reason: result.error.reason }) }))
			}
			game = result.value
			seq += 1
			stats = bumpStats(stats, "dams", seat)
			emit(MatchEvent.played({ view: view(), step: { kind: "dam", seat, points } }))
		},
	}
}
