import { RoomId } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Option, Schema } from "effect"
import type { Over } from "../match/store"
import type { MatchResult } from "../match/types"

export const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000
const MATCHES_FIRST = 3

const PromptState = Schema.Struct({
	counted: Schema.Int,
	dismissals: Schema.Literals([0, 1, 2]),
	snoozeUntil: Schema.NullOr(Schema.Finite),
	lastFinishedAt: Schema.NullOr(Schema.Finite),
	lastRoom: Schema.NullOr(RoomId),
})
export type PromptState = typeof PromptState.Type

const DEFAULT_STATE: PromptState = {
	counted: 0,
	dismissals: 0,
	snoozeUntil: null,
	lastFinishedAt: null,
	lastRoom: null,
}

const decodeSaved = Schema.decodeOption(Schema.fromJsonString(PromptState))
const keyOf = (userId: UserId) => `damdaman:rating:${userId}`

export const promptDue = (state: PromptState): boolean =>
	(state.dismissals === 0 && state.counted >= MATCHES_FIRST) ||
	(state.dismissals === 1 &&
		state.snoozeUntil !== null &&
		state.lastFinishedAt !== null &&
		state.lastFinishedAt >= state.snoozeUntil)

export const readPrompt = (userId: UserId, storage?: Pick<Storage, "getItem">): PromptState => {
	try {
		const raw = (storage ?? localStorage).getItem(keyOf(userId))
		return raw === null ? DEFAULT_STATE : Option.getOrElse(decodeSaved(raw), () => DEFAULT_STATE)
	} catch {
		return DEFAULT_STATE
	}
}

const update = (
	userId: UserId,
	storage: Pick<Storage, "getItem" | "setItem"> | undefined,
	change: (state: PromptState) => PromptState | null,
) => {
	try {
		const target = storage ?? localStorage
		const next = change(readPrompt(userId, target))
		if (next !== null) {
			target.setItem(keyOf(userId), JSON.stringify(next))
		}
	} catch {
		return
	}
}

export const countsAsFinish = (
	result: MatchResult | Over | null,
	room: RoomId | null,
	solo: boolean,
): boolean => (room !== null || solo) && (result?.kind === "win" || result?.kind === "draw")

export const recordFinish = (
	userId: UserId,
	roomId: RoomId | null,
	now: number,
	storage?: Pick<Storage, "getItem" | "setItem">,
): void =>
	update(userId, storage, (state) =>
		roomId !== null && roomId === state.lastRoom
			? null
			: {
					...state,
					counted: state.counted + 1,
					lastFinishedAt: now,
					lastRoom: roomId ?? state.lastRoom,
				},
	)

export const recordDismiss = (
	userId: UserId,
	now: number,
	storage?: Pick<Storage, "getItem" | "setItem">,
): void =>
	update(userId, storage, (state) => ({
		...state,
		dismissals: state.dismissals === 0 ? 1 : 2,
		snoozeUntil: now + SNOOZE_MS,
	}))
