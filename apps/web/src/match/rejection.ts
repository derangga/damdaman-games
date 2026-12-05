import type { Rejection } from "./types"

const turn = {
	not_your_turn: "It is not your turn.",
	not_your_stone: "That stone is not yours.",
	bad_path: "That path is not a legal move.",
	must_capture: "You must capture when you can.",
	must_continue_jump: "Keep jumping with the same stone.",
	backward_step: "Stones do not step backward.",
	king_step_count: "A king slides an odd number of points.",
} as const

const dam = {
	no_pending_dam: "There is no DAM to call.",
	wrong_count: "Pick the exact number of stones.",
	not_opponent_stone: "Pick the other player's stones.",
} as const

/** The line next to the buttons when the source turns a move down. */
export const rejectionText = (rejection: Rejection) => {
	switch (rejection._tag) {
		case "IllegalTurn":
			return turn[rejection.reason]
		case "IllegalDam":
			return dam[rejection.reason]
		case "StaleSeq":
			return "The board changed. Try again."
		case "NotPlaying":
			return "The match is over."
	}
}
