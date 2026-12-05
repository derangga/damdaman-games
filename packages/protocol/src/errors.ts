import { Schema } from "effect"
import { Seq } from "./ids"
import { RoomStatus } from "./setup"

// Only the errors that cross the socket. `reason` matches the engine's IllegalTurn and IllegalDam.
export class IllegalTurn extends Schema.TaggedError<IllegalTurn>()("IllegalTurn", {
	reason: Schema.Literals([
		"not_your_turn",
		"not_your_stone",
		"bad_path",
		"must_capture",
		"must_continue_jump",
		"backward_step",
		"king_step_count",
	]),
}) {}

export class IllegalDam extends Schema.TaggedError<IllegalDam>()("IllegalDam", {
	reason: Schema.Literals(["no_pending_dam", "wrong_count", "not_opponent_stone"]),
}) {}

export class StaleSeq extends Schema.TaggedError<StaleSeq>()("StaleSeq", {
	expected: Seq,
	got: Seq,
}) {}

export class NotPlaying extends Schema.TaggedError<NotPlaying>()("NotPlaying", {
	status: RoomStatus,
}) {}

/** The `error` of `game:rejected`. */
export const SocketError = Schema.Union([IllegalTurn, IllegalDam, StaleSeq, NotPlaying])
export type SocketError = typeof SocketError.Type
