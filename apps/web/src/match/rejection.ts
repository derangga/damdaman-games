import { Match } from "effect"
import { m } from "../paraglide/messages.js"
import type { Rejection } from "./types"

const turn = {
	not_your_turn: m.reject_not_your_turn,
	not_your_stone: m.reject_not_your_stone,
	bad_path: m.reject_bad_path,
	must_capture: m.reject_must_capture,
	must_continue_jump: m.reject_must_continue_jump,
	backward_step: m.reject_backward_step,
	king_step_count: m.reject_king_step_count,
} as const

const dam = {
	no_pending_dam: m.reject_no_pending_dam,
	wrong_count: m.reject_wrong_count,
	not_opponent_stone: m.reject_not_opponent_stone,
} as const

/** The line next to the buttons when the source turns a move down. */
export const rejectionText = (rejection: Rejection) =>
	Match.valueTags(rejection, {
		IllegalTurn: ({ reason }) => turn[reason](),
		IllegalDam: ({ reason }) => dam[reason](),
		StaleSeq: () => m.reject_stale_seq(),
		NotPlaying: () => m.reject_not_playing(),
	})
